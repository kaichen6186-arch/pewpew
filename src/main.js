import * as THREE from 'three';
import './ui/styles.css';
import { Settings } from './core/settings.js';
import { Profile } from './core/profile.js';
import { Input } from './core/input.js';
import { AudioEngine } from './core/audio.js';
import { Emitter, clamp, damp, lerp, rand, pick, wrapAngle } from './core/utils.js';
import { Bodycam } from './render/bodycam.js';
import { BodycamRig } from './render/rig.js';
import { World } from './render/world.js';
import { Viewmodel } from './render/viewmodel.js';
import { FX } from './render/fx.js';
import { Combat } from './game/combat.js';
import { AIDirector } from './game/ai.js';
import { Player, Bot, buildActorModel } from './game/entities.js';
import { ModeController } from './game/modes.js';
import { HUD } from './ui/hud.js';
import { Menu } from './ui/menu.js';

const loadingEl = document.getElementById('loading');
const loadingFill = document.getElementById('loading-fill');
const loadingStatus = document.getElementById('loading-status');
const progress = (p, msg) => { loadingFill.style.width = `${Math.round(p * 100)}%`; loadingStatus.textContent = msg; };

class Game extends Emitter {
  constructor() {
    super();
    this.state = 'boot';
    this.time = 0;
    this.frameCount = 0;
    this.fps = 60;
    this.actors = [];
    this.lastResult = null;
    this.qualityWatch = { t: 0, frames: 0, slow: 0 };
    this.pinnedQuality = false;
    this.cameraMode = 0;
  }

  async boot() {
    const canvas = document.getElementById('scene');
    this.settings = new Settings();
    this.profile = new Profile();
    this.input = new Input(this.settings, canvas);
    this.audio = new AudioEngine(this.settings);

    progress(0.08, 'INITIALIZING WEBGL2 RENDERER...');
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: false, powerPreference: 'high-performance', stencil: false,
    });
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.autoClear = false;
    // Diagnostics for bug reports: which GPU/driver path the browser actually gave us
    try {
      const gl = this.renderer.getContext();
      const dbg = gl.getExtension('WEBGL_debug_renderer_info');
      console.info('[render] GPU:', dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
        '| float RT:', !!this.renderer.extensions.has('EXT_color_buffer_float'));
    } catch { /* diagnostics only */ }

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(111, window.innerWidth / window.innerHeight, 0.05, 180);
    this.scene.add(this.camera);

    progress(0.2, 'CALIBRATING BODYCAM OPTICS...');
    this.bodycam = new Bodycam(this.renderer, this.settings);
    this.rig = new BodycamRig(this.camera, this.settings);
    this.world = new World(this.scene, this.settings, this.renderer);
    this.viewmodel = new Viewmodel(this.camera, this.audio, this.world.physics);

    progress(0.35, 'LOADING PBR SURFACES...');
    await this.world.loadTextures();
    progress(0.65, 'BUILDING SECTOR 07...');
    this.world.build();
    progress(0.8, 'SPAWNING FX & AUDIO...');
    this.fx = new FX(this.scene, this.world.physics, this.world);
    this.combat = new Combat(this.world, this.audio, this.fx, this.settings, this.profile);
    this.ai = new AIDirector(this.world, this.combat, this.audio, this.settings);
    this.player = new Player(this.profile, this.settings, [-2, 0, 4]);
    this.world.actors = [this.player];
    this.combat.playerRef = this.player;
    this.rig.reset(-2, 0, 4, -0.3);

    progress(0.9, 'EQUIPPING LOADOUT...');
    await this.viewmodel.setWeapon(this.player.weaponId, this.player.attachments, this.profile.loadout.perks);

    this.hud = new HUD(document.getElementById('hud'), this.settings);
    this.modeController = new ModeController(this.buildContext());
    const menuCtx = {
      game: this, settings: this.settings, profile: this.profile,
      input: this.input, audio: this.audio,
      onDeploy: (mode) => this.deploy(mode),
      onResume: () => this.resume(),
      onQuit: () => this.toMenu(),
      onRefreshWeapon: () => this.refreshWeapon(),
      onGraphicsChange: () => this.applyGraphics(),
    };
    this.menu = new Menu(document.getElementById('ui'), menuCtx);
    this.setupEvents();

    this.applyGraphics();
    this.onResize();
    this.audio.init();
    progress(1, 'READY');
    setTimeout(() => loadingEl.classList.add('hidden'), 220);

    this.state = 'menu';
    this.menu.open('main');
    this.lastFrame = performance.now();
    requestAnimationFrame((t) => this.loop(t));
    window.__GAME = this; // debug handle
  }

  buildContext() {
    const game = this;
    return {
      world: this.world, player: this.player, profile: this.profile,
      settings: this.settings, audio: this.audio, fx: this.fx, combat: this.combat,
      camera: this.camera, rig: this.rig, viewmodel: this.viewmodel,
      // Live getter: the mode controller keeps this object for the whole match
      get time() { return game.time; },
      notify: (t, s = '', d = 2.4) => this.hud.banner(t, s, d),
      onHit: (headshot, kills) => { this.hud.hitmarker(headshot); this.settings.emit('hitmarker', headshot, kills); },
      onShot: () => {},
      onWeaponChange: () => this.equipCurrentWeapon(),
      onMatchEnd: (r) => this.finishMatch(r),
      spawnZombie: (type) => this.spawnZombie(type),
      spawnEnemies: (n) => this.spawnTeam('enemy', n),
      spawnSquad: () => this.spawnTeam('ally', 3),
      spawnAlly: () => this.spawnTeam('ally', 1),
      spawnRangeTargets: () => this.spawnRangeTargets(),
      respawnPlayer: () => this.respawnPlayer(),
    };
  }

  setupEvents() {
    window.addEventListener('resize', () => this.onResize());
    this.input.on('lock', (locked) => {
      if (!locked && this.state === 'playing' && !this.menu.active) this.pause();
    });
    this.settings.on('callout', (msg) => {
      if (this.settings.get('subtitles')) this.hud.setPrompt(msg);
      setTimeout(() => { if (this.state === 'playing') this.hud.setPrompt(''); }, 2600);
    });
    this.settings.on('binds', () => this.input.refreshBinds());
    this.combat.on('kill', (ev) => {
      this.hud.addKill(ev.killer === 'ally' ? (ev.actor === this.player ? 'UNIT-07' : 'FIRETEAM') : 'HOSTILE',
        ev.victim, ev.headshot, ev.killer);
      this.modeController.onKill(ev);
    });
    this.combat.on('playerDamaged', ({ amount, sourcePos }) => {
      if (!sourcePos || amount < 3) return;
      const dx = sourcePos[0] - this.player.pos.x, dz = sourcePos[2] - this.player.pos.z;
      const worldAngle = Math.atan2(-dx, -dz);
      this.hud.damageDirection(-wrapAngle(worldAngle - this.rig.yaw));
    });
    this.combat.on('playerDeath', () => {
      this.player.dead = true;
      this.player.deadT = 0;
      this.modeController.onPlayerDeath();
    });
    this.rig.onFootstep = (sprinting) => this.audio.playFootstep(sprinting);
  }

  onResize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.bodycam.allocate(w, h);
  }
  applyGraphics() {
    this.bodycam.allocate(window.innerWidth, window.innerHeight);
    this.audio.applySettings();
    const s = this.settings.get('shadows');
    this.renderer.shadowMap.enabled = s !== 'off';
    this.scene.traverse((o) => {
      if (o.isLight && o.shadow) o.castShadow = s !== 'off';
    });
    this.sunCast = s !== 'off';
    if (this.world.sun) this.world.sun.castShadow = s !== 'off';
    if (this.world.flashlight) {
      this.world.flashlight.castShadow = s !== 'off';
      const sz = s === 'high' ? 2048 : 1024;
      if (this.world.flashlight.shadow.mapSize.x !== sz) {
        this.world.flashlight.shadow.mapSize.set(sz, sz);
        this.world.flashlight.shadow.map?.dispose();
        this.world.flashlight.shadow.map = null;
      }
    }
    this.settings.dirtyGraphics = false;
  }

  /** Full reset to the selected loadout (ammo, HP, gear) and re-equip the viewmodel. */
  async refreshWeapon() {
    if (!this.player) return;
    this.player.resetLoadout();
    await this.equipCurrentWeapon();
  }
  /** Re-equip only the viewmodel for the currently selected slot (no loadout reset). */
  async equipCurrentWeapon() {
    if (!this.player) return;
    await this.viewmodel.setWeapon(this.player.weaponId, this.player.attachments, this.profile.loadout.perks);
  }

  async deploy(mode) {
    this.audio.init();
    this.clearActors();
    this.player.resetLoadout();
    this.player.dead = false;
    this.player.deadT = 0;
    this.player.pos.set(-2, 0, 4);
    this.player.vertVel = 0;
    this.player.lastDamageT = -100;
    this.player.damageFlash = 0;
    this.player.flashlightOn = mode === 'night';
    this.rig.reset(-2, 0, 4, -0.3);
    this.state = 'playing';
    this.hud.el.killfeed.innerHTML = '';
    document.getElementById('hud').classList.remove('hidden');
    await this.viewmodel.setWeapon(this.player.weaponId, this.player.attachments, this.profile.loadout.perks);
    this.modeController.start(mode);
    this.hud.banner(mode === 'range' ? 'FIRE RANGE' : mode === 'tdm' ? 'TEAM DEATHMATCH' :
      mode === 'zombie' ? 'OUTBREAK' : mode === 'night' ? 'NIGHT RAID' : 'GUN GAME',
      mode === 'range' ? 'TEST YOUR LOADOUT' : 'SECTOR 07 // ENGAGE');
    this.input.requestLock();
  }
  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.menu.open('pause');
  }
  resume() {
    this.state = 'playing';
    this.input.requestLock();
  }
  toMenu() {
    this.state = 'menu';
    this.clearActors();
    this.player.dead = false;
    this.player.pos.set(-2, 0, 4);
    this.rig.reset(-2, 0, 4, -0.3);
    document.getElementById('hud').classList.add('hidden');
    this.world.setNight(false);
    this.menu.open('main');
  }
  finishMatch(result) {
    this.lastResult = result;
    this.state = 'end';
    this.input.exitLock();
    this.menu.open('end');
  }
  clearActors() {
    for (const a of this.actors) a.dispose(this.scene);
    this.actors = [];
    this.world.actors = [this.player];
  }

  async spawnActor(actor, variant = 0, isZombie = false) {
    const modelData = await buildActorModel(actor.team, variant, actor.weaponId);
    actor.model = modelData.root;
    actor.mixer = modelData.mixer;
    actor.clips = modelData.clips;
    actor.model.position.copy(actor.pos);
    actor.model.rotation.y = actor.yaw;
    if (actor.scale) actor.model.scale.setScalar(actor.scale);
    this.scene.add(actor.model);
    this.actors.push(actor);
    this.world.actors.push(actor);
    actor.playAnim('Idle', 0.01);
  }
  pickSpawn(team) {
    const pts = this.world.physics.spawnPoints[team] || [[0, 0, 20]];
    const from = this.player.pos;
    let best = pts[0], bestScore = -Infinity;
    for (const p of pts) {
      const d = Math.hypot(p[0] - from.x, p[2] - from.z);
      const score = d + rand(-5, 5) + (d > 14 ? 12 : 0);
      if (score > bestScore) { bestScore = score; best = p; }
    }
    const [x, z] = this.world.physics.nudgeClear(best[0], best[2], 0.45);
    return [x, 0, z];
  }
  spawnZombie(type = 'shambler') {
    const pos = this.pickSpawn('zombie');
    const b = new Bot('zombie', pos, { zombieType: type });
    this.spawnActor(b, Math.floor(rand(0, 3)), true);
    return b;
  }
  spawnRangeTargets() {
    for (const [x, z] of [[-2, -6], [3, -11], [-5, -16]]) {
      const b = new Bot('enemy', [x, 0, z], { name: 'TARGET', weaponId: 'm4' });
      b.isDummy = true;
      b.hp = b.maxHp = 1000;
      b.yaw = 0;
      this.spawnActor(b, 0, false);
    }
  }
  spawnTeam(team, count = 1) {
    for (let i = 0; i < count; i++) {
      const pos = this.pickSpawn(team === 'ally' ? 'ally' : 'enemy');
      const weapons = team === 'ally' ? ['m4', 'ak', 'recon', 'bullpup'] : ['ak', 'm4', 'mp5', 'battle', 'bullpup'];
      const b = new Bot(team, pos, { weaponId: pick(weapons) });
      this.spawnActor(b, Math.floor(rand(0, 3)), false);
    }
  }
  respawnPlayer() {
    let [x, , z] = this.pickSpawn('ally');
    if (this.modeController.mode === 'zombie') {
      const zombies = this.actors.filter((a) => a.zombieType && !a.dead);
      let best = -Infinity;
      for (const p of this.world.physics.spawnPoints.ally) {
        const [nx, nz] = this.world.physics.nudgeClear(p[0], p[2], 0.45);
        const nearest = zombies.reduce((m, a) => Math.min(m, Math.hypot(a.pos.x - nx, a.pos.z - nz)), 999);
        if (nearest > best) { best = nearest; x = nx; z = nz; }
      }
    }
    this.player.pos.set(x, 0, z);
    this.player.vertVel = 0;
    this.player.dead = false;
    this.player.deadT = 0;
    this.player.damageFlash = 0;
    this.player.lastDamageT = this.time;
    this.rig.reset(x, 0, z, this.rig.yaw);
    this.refreshWeapon().then(() => {
      // Gun Game keeps the player's ladder tier across respawns
      if (this.modeController.mode === 'gungame' && !this.modeController.ended) this.modeController.equipLadderWeapon();
    });
  }

  /** Handle discrete input & continuous movement (called per shutter substep) */
  stepPlayer(dt, firstSubstep, lookDX, lookDY) {
    const p = this.player;
    const s = this.settings;
    const i = this.input;
    if (i.pollGamepad) i.pollGamepad();

    if (firstSubstep) {
      if (i.wasPressed('pause')) { this.pause(); return; }
      const showSB = i.isDown('scoreboard');
      if (showSB !== this.sbVisible || (showSB && this.time - (this.sbLast || 0) > 0.35)) {
        this.sbVisible = showSB;
        this.sbLast = this.time;
        this.menu.showScoreboard(showSB);
      }
      if (i.wasPressed('camera')) {
        this.cameraMode = (this.cameraMode + 1) % 3;
        s.set('fisheye', this.cameraMode === 0 ? 0.82 : this.cameraMode === 1 ? 0.2 : 0.95);
        s.set('nvg', this.cameraMode === 2 ? !s.get('nvg') : false);
        this.hud.banner(this.cameraMode === 0 ? 'BODYCAM LENS' : this.cameraMode === 1 ? 'CLEAN OPTICS' : 'NIGHT VISION');
      }
      if (i.wasPressed('flashlight')) { p.flashlightOn = !p.flashlightOn; this.audio.click(); }
      if (i.wasPressed('fireMode')) {
        const modes = p.weaponDef.fireModes;
        p.fireMode = modes[(modes.indexOf(p.fireMode) + 1) % modes.length];
        this.audio.click();
      }
      if (i.wasPressed('slot1')) p.switchSlot(0);
      if (i.wasPressed('slot2')) p.switchSlot(1);
      if (i.wasPressed('slot3')) p.switchSlot(2);
      if (i.wasPressed('medkit') && p.medkits > 0 && p.hp < p.maxHp && !p.dead) {
        p.medkits--;
        const heal = 55 * (this.profile.loadout.perks.includes('combatmedic') ? 1.4 : 1);
        p.hp = Math.min(p.maxHp, p.hp + heal);
        this.audio.reloadClick(2);
        this.hud.banner('MEDKIT APPLIED', `+${Math.round(heal)} HP`, 1.1);
      }
      if (i.wasPressed('grenade') && this.modeController.mode !== 'range') this.combat.throwFrag(p, this.rig, this.buildContext());
      if (i.wasPressed('reload') && p.startReload(this.audio)) this.viewmodel.startReload(p.reloadDur);
      if (s.get('adsToggle') && i.wasPressed('aim')) this.adsHeld = !this.adsHeld;
      if (s.get('sprintToggle') && i.wasPressed('sprint')) this.sprintHeld = !this.sprintHeld;
      if (s.get('crouchToggle') && i.wasPressed('crouch')) this.crouchHeld = !this.crouchHeld;
    }
    if (p.dead) {
      p.horizontalSpeed = 0;
      this.rig.update(dt, p);
      this.viewmodel.update(dt, { aiming: false, speed: 0, lookDX: 0, lookDY: 0, sprinting: false, crouching: false, weaponLight: false });
      return;
    }

    // Look (distributed across substeps so shutter captures rotation smear)
    const adsFactor = p.aiming ? s.get('adsSens') : 1;
    if (lookDX || lookDY) this.rig.addLook(lookDX * adsFactor, lookDY * adsFactor);

    // Movement intent
    let fwd = (i.isDown('forward') ? 1 : 0) - (i.isDown('back') ? 1 : 0);
    let side = (i.isDown('right') ? 1 : 0) - (i.isDown('left') ? 1 : 0);
    const len = Math.hypot(fwd, side) || 1;
    fwd /= len; side /= len;
    this.adsHeld = s.get('adsToggle') ? this.adsHeld : i.isDown('aim');
    this.sprintHeld = s.get('sprintToggle') ? this.sprintHeld : i.isDown('sprint');
    this.crouchHeld = s.get('crouchToggle') ? this.crouchHeld : i.isDown('crouch');
    p.aiming = !!this.adsHeld && !p.reloadT;
    p.crouching = !!this.crouchHeld;
    p.sprinting = !!this.sprintHeld && fwd > 0.2 && !p.aiming && !p.crouching && p.reloadT <= 0;
    p.lean = (i.isDown('leanRight') ? 1 : 0) - (i.isDown('leanLeft') ? 1 : 0);
    p.lean *= p.sprinting ? 0 : 1;

    const perkSpeed = this.profile.loadout.perks.includes('lightfoot') ? 1.12 : 1;
    const wSpeed = p.weaponDef.moveSpeed;
    let speed = (p.sprinting ? 5.2 : p.crouching ? 1.7 : 3.1) * wSpeed * perkSpeed;
    if (p.aiming) speed *= 0.62;
    const yaw = this.rig.yaw;
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const rx = Math.cos(yaw), rz = -Math.sin(yaw);
    const mx = (fx * fwd + rx * side) * speed;
    const mz = (fz * fwd + rz * side) * speed;

    p.vertVel -= 18 * dt;
    if (i.wasPressed('jump') && p.grounded && !p.crouching) p.vertVel = 5.4;
    const grounded = this.world.physics.moveCylinder(p.pos, mx * dt, p.vertVel * dt, mz * dt, p.radius, p.height);
    if (grounded) p.vertVel = 0;
    p.grounded = grounded;
    p.horizontalSpeed = Math.hypot(mx, mz) * (grounded ? 1 : 0.85);

    // Cooldowns & reload
    p.fireCooldown = Math.max(0, p.fireCooldown - dt);
    p.recoilSpread = damp(p.recoilSpread, 0, 6.5, dt);
    p.damageFlash = Math.max(0, p.damageFlash - dt * 1.8);
    if (p.bruteShake) { this.rig.addShake(p.bruteShake); p.bruteShake = 0; }
    if (p.reloadT > 0) {
      p.reloadT -= dt;
      if (p.reloadT <= 0) {
        p.reloadT = 0;
        const a = p.currentAmmo, st = p.stats;
        const take = Math.min(st.mag - a.mag, a.reserve);
        a.mag += take; a.reserve -= take;
        this.viewmodel.cancelReload();
      }
    }
    // Firing (one shot per trigger pull for semi/bolt/pump, sustained for auto)
    const isAuto = p.weaponDef.auto || p.fireMode === 'auto';
    const trigger = isAuto ? i.isDown('fire') : i.wasPressed('fire');
    if (trigger && p.fireCooldown <= 0) {
      this.combat.firePlayer(p, this.rig, this.viewmodel, this.buildContext());
    }

    this.rig.update(dt, p);
    this.viewmodel.update(dt, {
      aiming: p.aiming, speed: p.horizontalSpeed, lookDX, lookDY,
      sprinting: p.sprinting, crouching: p.crouching,
      weaponLight: p.stats.hasLight && p.flashlightOn,
      camPos: this.camera.position, yaw: this.rig.yaw,
    });
  }

  updateActorModels(dt) {
    // Iterate over a snapshot: dead actors are spliced out below
    for (const a of [...this.actors]) {
      if (!a.model) continue;
      a.model.position.copy(a.pos);
      a.model.rotation.y = a.yaw;
      if (a.dead) {
        a.deadT += dt;
        a.updateAnim(dt, 0);
        if (a.deadT > 12) {
          a.dispose(this.scene);
          const idx = this.actors.indexOf(a), widx = this.world.actors.indexOf(a);
          if (idx >= 0) this.actors.splice(idx, 1);
          if (widx >= 0) this.world.actors.splice(widx, 1);
        }
      }
    }
  }

  loop(now) {
    requestAnimationFrame((t) => this.loop(t));
    let rawDt = (now - this.lastFrame) / 1000;
    this.lastFrame = now;
    rawDt = clamp(rawDt, 0.001, 0.05);
    const cap = this.settings.get('fpsCap');
    if (cap > 0 && rawDt < 1 / cap - 0.001) return;
    this.time += rawDt;
    this.frameCount++;
    this.fps = damp(this.fps, 1 / Math.max(rawDt, 0.001), 3, rawDt);
    if (this.settings.dirtyGraphics) this.applyGraphics();

    const w = window.innerWidth, h = window.innerHeight;
    this.bodycam.allocate(w, h);

    let exposures = this.state === 'playing' ? this.settings.get('shutter') : 1;
    if (this.state === 'menu' && this.frameCount % 2 === 0) exposures = 0;
    this.bodycam.beginFrame(exposures);

    if (this.state === 'playing') {
      const lookDX = this.input.mouseDX, lookDY = this.input.mouseDY;
      for (let sub = 0; sub < exposures; sub++) {
        const subDt = rawDt / exposures;
        this.stepPlayer(subDt, sub === 0, lookDX / exposures, lookDY / exposures);
        if (this.state !== 'playing') break;
        const ctx = this.buildContext();
        this.ai.update(subDt, this.actors, this.player, this.time, this.modeController.mode);
        this.combat.update(subDt, ctx);
        this.fx.update(subDt);
        this.modeController.update(subDt);
        this.updateActorModels(subDt);
        this.world.update(subDt, this.camera, this.time);
        this.world.updateFlashlight(this.camera, this.player.flashlightOn, this.time);
        this.bodycam.captureExposure(this.scene, this.camera);
      }
      // Audio listener & HUD
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      this.audio.setListener([this.camera.position.x, this.camera.position.y, this.camera.position.z], [fwd.x, fwd.y, fwd.z]);
      this.hud.update(rawDt, {
        ...this.modeController.getHUDStats(),
        subobjective: this.modeController.mode === 'zombie' ? `INFECTED REMAINING: ${this.actors.filter((a) => a.zombieType && !a.dead).length + this.modeController.spawnQueue.length}` : 'AXON BWC-7 // LIVE',
        player: this.player, yaw: this.rig.yaw, fps: this.fps,
        squad: this.actors.filter((a) => a.team === 'ally' && a !== this.player),
      });
      this.autoQuality(rawDt);
      this.input.endFrame();
    } else {
      // Menu / paused / end: live cinematic bodycam feed of the compound
      if (this.state === 'menu') {
        this.rig.yaw += rawDt * 0.055;
        this.rig.camYaw = damp(this.rig.camYaw, this.rig.yaw, 3, rawDt);
        this.rig.pitch = Math.sin(this.time * 0.15) * 0.04;
        this.rig.camPitch = damp(this.rig.camPitch, this.rig.pitch * 0.72, 3, rawDt);
        const aspect = this.camera.aspect || 16 / 9;
        this.camera.fov = 2 * Math.atan(2.60509 / aspect) * 180 / Math.PI;
        this.camera.updateProjectionMatrix();
        this.camera.position.set(-2 + Math.sin(this.time * 0.08) * 1.5, 1.45, 4 + Math.cos(this.time * 0.08) * 1.5);
        this.camera.rotation.set(this.rig.camPitch, this.rig.camYaw, Math.sin(this.time * 0.3) * 0.008, 'YXZ');
      }
      this.viewmodel.root.visible = this.state === 'paused';
      this.world.update(rawDt, this.camera, this.time);
      this.world.updateFlashlight(this.camera, false, this.time);
      this.bodycam.captureExposure(this.scene, this.camera);
    }
    if (this.state === 'playing') this.viewmodel.root.visible = true;

    const zoom = this.player.aiming ? lerp(1, this.player.stats.adsFov, this.viewmodel.ads) : 1;
    const camFwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
    const sunVec = this.world.sun.position.clone().sub(this.camera.position);
    const sunFacing = sunVec.clone().normalize().dot(camFwd);
    const sunNDC = this.world.sun.position.clone().project(this.camera);
    if (this.bodycam.consumeSafeModeEvent()) {
      this.hud.banner('SAFE GRAPHICS', 'AUTO-FALLBACK ENGAGED', 4);
    }
    this.bodycam.resolve(rawDt, {
      damage: this.player.damageFlash,
      lowHealth: this.player.dead ? 1 : clamp(1 - this.player.hp / 35, 0, 1),
      night: this.world.night,
      zoom,
      skew: clamp(-this.rig.camYawVel * 0.003, -0.035, 0.035),
      sunPos: new THREE.Vector2(sunNDC.x * 0.5 + 0.5, sunNDC.y * 0.5 + 0.5),
      sunStrength: this.world.night ? 0 : clamp((sunFacing - 0.35) * 1.2, 0, 1),
    });
  }

  autoQuality(dt) {
    if (this.pinnedQuality) return;
    const q = this.qualityWatch;
    q.t += dt; q.frames++;
    if (dt > 0.024) q.slow++;
    if (q.t >= 2.5) {
      const avg = q.t / q.frames;
      const tiers = ['ultra', 'high', 'medium', 'low'];
      const cur = tiers.indexOf(this.settings.get('preset'));
      if (avg > 0.024 && cur < tiers.length - 1) {
        this.settings.applyPreset(tiers[cur + 1]);
        this.applyGraphics();
        this.hud.banner('QUALITY ADJUSTED', tiers[cur + 1].toUpperCase(), 1.4);
      }
      q.t = 0; q.frames = 0; q.slow = 0;
    }
  }
}

const game = new Game();
game.boot().catch((err) => {
  console.error(err);
  loadingStatus.textContent = 'BOOT ERROR: ' + err.message;
});
