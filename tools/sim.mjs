#!/usr/bin/env node
// Headless gameplay simulation agent: mocks browser globals and runs real
// game logic (physics, AI, ballistics, modes, progression) for many frames.
import fs from 'node:fs';
import path from 'node:path';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
globalThis.window = { addEventListener() {}, devicePixelRatio: 1 };
globalThis.document = { addEventListener() {}, createElement: () => ({ getContext: () => ({}) }) };
Object.defineProperty(globalThis, 'navigator', { value: { getGamepads: () => [] }, configurable: true });

const { Settings } = await import('../src/core/settings.js');
const { Profile } = await import('../src/core/profile.js');
const { PhysicsWorld } = await import('../src/core/physics.js');
const { Player, Bot } = await import('../src/game/entities.js');
const { Combat } = await import('../src/game/combat.js');
const { AIDirector } = await import('../src/game/ai.js');
const { ModeController } = await import('../src/game/modes.js');
const { WEAPONS, resolveWeaponStats } = await import('../src/game/weapons.js');
const THREE = await import('three');

let failures = 0;
const assert = (cond, msg) => { if (!cond) { console.error('  ✗', msg); failures++; } };

console.log('=== HEADLESS GAMEPLAY SIMULATION ===');
const settings = new Settings();
const profile = new Profile();
const physics = new PhysicsWorld();
physics.spawnPoints = {
  player: [[0, 0, 4]], ally: [[-3, 0, 6], [3, 0, 6], [-4, 0, 8]],
  enemy: [[20, 0, -20], [-20, 0, -20], [20, 0, 20], [-20, 0, 20]],
  zombie: [[20, 0, -20], [-20, 0, -20], [20, 0, 20], [-20, 0, 20], [0, 0, -25], [0, 0, 25]],
};
// A few walls so LOS & steering are exercised
physics.addBox(0, 1.5, -8, 6, 3, 0.5, { material: 'concrete', cover: true });
physics.addBox(-8, 1.5, 0, 0.5, 3, 6, { material: 'metal', cover: true });

const fxCalls = { tracer: 0, impact: 0, explosion: 0, shell: 0 };
const fx = {
  spawnTracer: () => fxCalls.tracer++, spawnImpact: () => fxCalls.impact++,
  spawnExplosion: () => fxCalls.explosion++, spawnShell: () => fxCalls.shell++,
  spawnMuzzleSmoke() {},
};
const audioCalls = {};
const audio = new Proxy({}, { get: (_, k) => (...args) => { audioCalls[k] = (audioCalls[k] || 0) + 1; } });
const world = { physics, actors: [], group: new THREE.Group(), addDecal() {}, setNight(v) { this.night = v; }, night: false };
const player = new Player(profile, settings, [0, 0, 4]);
world.actors.push(player);
const combat = new Combat(world, audio, fx, settings, profile);
combat.playerRef = player;
const ai = new AIDirector(world, combat, audio, settings);
const camera = new THREE.PerspectiveCamera(111, 16 / 9, 0.05, 180);
camera.position.set(0, 1.42, 4);
const rig = { addRecoil() {}, addShake() {} };
const viewmodel = { getMuzzleWorld: () => new THREE.Vector3(0.15, 1.3, 3.5), fire() {} };

let ended = null, notifications = 0, weaponChanges = 0;
let simTime = 0;
const ctx = {
  world, player, profile, settings, audio, fx, combat, camera, rig, viewmodel,
  get time() { return simTime; },
  notify: () => notifications++,
  onHit: () => {}, onShot: () => {},
  onWeaponChange: () => weaponChanges++,
  onMatchEnd: (r) => { ended = r; },
  spawnZombie: (type) => { const [x,z] = physics.nudgeClear(...pickSpawn('zombie')); return spawnActor(new Bot('zombie', [x,0,z], { zombieType: type })); },
  spawnEnemies: (n) => { for (let i = 0; i < n; i++) spawnActor(new Bot('enemy', pickSpawn('enemy'), { weaponId: 'ak' })); },
  spawnSquad: () => { for (let i = 0; i < 3; i++) spawnActor(new Bot('ally', pickSpawn('ally'), { weaponId: 'm4' })); },
  spawnAlly: () => spawnActor(new Bot('ally', pickSpawn('ally'), { weaponId: 'm4' })),
  spawnRangeTargets: () => {},
  respawnPlayer: () => { player.dead = false; player.hp = player.maxHp; player.pos.set(0, 0, 4); },
};
function pickSpawn(kind) {
  const pts = physics.spawnPoints[kind];
  const p = pts[Math.floor(Math.random() * pts.length)];
  return [p[0], p[2]];
}
async function spawnActor(actor) {
  // Stub mixer (no GLTF needed in Node)
  actor.mixer = { update() {}, clipAction: () => ({ reset: () => ({ setLoop: () => ({ fadeIn: () => ({ play: () => {} }) }) }), fadeOut() {} }) };
  actor.clips = {};
  world.actors.push(actor);
  return actor;
}
const modes = new ModeController(ctx);
combat.on('kill', (ev) => modes.onKill(ev));
combat.on('playerDeath', () => modes.onPlayerDeath());

// Test 1: settings & profile persistence, bind swapping, purchases
settings.set('sens', 0.0033);
settings.setBind('reload', 'KeyW');
assert(settings.get('binds').reload === 'KeyW' && settings.get('binds').forward === 'KeyR', 'bind swapping');
assert(settings.export().includes('0.0033'), 'settings export');
const s2 = new Settings();
assert(s2.get('sens') === 0.0033, 'settings reload from localStorage');
profile.addXP(20000);
profile.addCredits(10000);
assert(profile.buy('weapon', 'ak'), 'buy weapon');
assert(profile.owns('weapon', 'ak'), 'own weapon');
assert(profile.equipWeapon('primary', 'ak'), 'equip weapon');
assert(profile.buy('attachment', 'reddot'), 'buy attachment');
profile.toggleAttachment('ak', 'optic', 'reddot');
assert(profile.loadout.attachments.ak.optic === 'reddot', 'attach optic');
profile.buy('perk', 'quickhands');
profile.equipPerk('quickhands');
const st = resolveWeaponStats('ak', profile.loadout.attachments.ak, profile.loadout.perks);
assert(st.reload < WEAPONS.ak.reload, 'perk reduces reload');
console.log('  ✓ settings, keybinds, profile, purchases, attachments, perks');

// Test 2: Zombie outbreak 90s simulation with active player fire
modes.start('zombie');
assert(modes.wave === 1 && modes.spawnQueue.length > 0, 'zombie wave started');
let dt = 1 / 60, shots = 0;
for (let f = 0; f < 7200; f++) {
  simTime = modes.time;
  modes.update(dt);
  ai.update(dt, world.actors.filter(a=>a!==player), player, modes.time, 'zombie');
  combat.update(dt, ctx);
  if (player.reloadT > 0) { player.reloadT -= dt; if (player.reloadT <= 0) { const a = player.currentAmmo, st = player.stats; const take = Math.min(st.mag - a.mag, a.reserve); a.mag += take; a.reserve -= take; player.reloadT = 0; } }
  // Aim at nearest zombie and fire
  const z = world.actors.filter((a) => a.zombieType && !a.dead &&
      physics.lineOfSight([0,1.48,4],[a.pos.x,a.pos.y+1.35,a.pos.z]))
    .sort((a,b) => player.pos.distanceToSquared(a.pos) - player.pos.distanceToSquared(b.pos))[0];
  player.fireCooldown = Math.max(0, player.fireCooldown - dt);
  player.recoilSpread = Math.max(0, player.recoilSpread - dt * 0.1);
  if (z && player.fireCooldown <= 0 && !player.dead && player.reloadT <= 0) {
    const d = new THREE.Vector3(z.pos.x - camera.position.x, z.pos.y + 1.35 - camera.position.y, z.pos.z - camera.position.z).normalize();
    camera.quaternion.setFromRotationMatrix(new THREE.Matrix4().lookAt(camera.position, camera.position.clone().add(d), new THREE.Vector3(0, 1, 0)));
    combat.firePlayer(player, rig, viewmodel, ctx);
    shots++;
  }
  if (player.dead) ctx.respawnPlayer();
  if (player.currentAmmo.reserve < 30) player.refillAmmo();
}
assert(modes.kills > 0, `zombie kills > 0 (got ${modes.kills})`);
assert(modes.wave >= 2, `waves advanced (got ${modes.wave})`);
assert(fxCalls.tracer > 0 && fxCalls.impact > 0, 'ballistic FX emitted');
assert(profile.data.stats.shots > 0 && profile.data.stats.hits > 0, 'accuracy stats tracked');
console.log(`  ✓ zombie sim: ${modes.kills} kills, wave ${modes.wave}, ${shots} shots, ${fxCalls.impact} impacts`);

// Test 3: TDM 4v4 with bot teammates & enemies
world.actors = [player];
ctx.spawnSquad();
ctx.spawnEnemies(4);
assert(world.actors.filter((a) => a.team === 'ally').length === 4, '4 ally operators incl. player');
assert(world.actors.filter((a) => a.team === 'enemy').length === 4, '4 enemy operators');
modes.start('tdm');
for (let f = 0; f < 26000 && !ended; f++) {
  simTime = modes.time;
  modes.update(dt);
  ai.update(dt, world.actors.filter(a=>a!==player), player, modes.time, 'tdm');
  combat.update(dt, ctx);
  if (player.dead) ctx.respawnPlayer();
  if (player.currentAmmo.reserve < 30) player.refillAmmo();
}
assert(modes.allyScore + modes.enemyScore > 0, `TDM engagements produced kills (${modes.allyScore}-${modes.enemyScore})`);
assert(ended !== null, 'match ended with report');
assert(profile.data.stats.kills > 0, 'profile stats persisted');
console.log(`  ✓ TDM sim: ${modes.allyScore}-${modes.enemyScore}, ended=${!!ended}, credits=${profile.data.credits}`);

// Test 4: Gun Game ladder & Night Raid
world.actors = [player];
modes.start('gungame');
assert(modes.getObjective().includes('TIER 1'), 'gun game starts at tier 1');
modes.onKill({ killer: 'ally', victim: 'HOSTILE', victimTeam: 'enemy', headshot: false });
assert(player.weaponId === 'mp5', 'gun game advances weapon');
// Regression: health must not regenerate while recently damaged (shared game clock)
simTime = 10; combat.update(0, ctx);
player.hp = 50; player.armor = 0; player.lastDamageT = -100;
combat.applyDamage(player, 5, false, 'enemy');
assert(player.lastDamageT === 10, 'damage stamps the game clock');
simTime = 12; modes.update(1);
assert(player.hp === 45, 'no regen within 6 s of damage (hp=' + player.hp + ')');
simTime = 20; modes.update(1);
assert(player.hp > 45, 'regen resumes after 6 s without damage');
player.hp = player.maxHp;
modes.start('night');
assert(world.night === true && player.flashlightOn === true, 'night raid blackout + flashlight');
console.log('  ✓ gun game ladder & night raid');

// Bodycam meter health: a broken GPU readback must be detected, a normal frame must not
const { meterLooksBroken } = await import('../src/render/bodycam.js');
const flatWhite = new Uint8Array(32 * 18 * 4).fill(255);
const flatBlack = new Uint8Array(32 * 18 * 4).fill(0);
const normal = new Uint8Array(32 * 18 * 4);
for (let i = 0; i < normal.length; i += 4) { normal[i] = 90 + (i % 37); normal[i + 1] = normal[i]; normal[i + 2] = normal[i]; normal[i + 3] = 255; }
assert(meterLooksBroken(flatWhite, 1.0) === true, 'saturated readback flagged');
assert(meterLooksBroken(flatBlack, 1.0) === true, 'zero readback flagged');
assert(meterLooksBroken(normal, 1.0) === false, 'normal meter not flagged');
assert(meterLooksBroken(normal, 0.02) === true, 'exposure pinned at floor flagged');
console.log('  ✓ bodycam meter health check');

console.log(failures ? `  ✗ ${failures} FAILURE(S)` : '  ✓ ALL SIMULATIONS PASSED');
process.exit(failures ? 1 : 0);
