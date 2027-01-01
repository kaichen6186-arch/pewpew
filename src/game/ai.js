import * as THREE from 'three';
import { clamp, damp, lerp, rand, pick, wrapAngle } from '../core/utils.js';

const DIFFICULTY = {
  recruit: { accuracy: 0.45, reaction: 0.55, damage: 0.7, speed: 0.9 },
  regular: { accuracy: 0.68, reaction: 0.34, damage: 1.0, speed: 1.0 },
  veteran: { accuracy: 0.82, reaction: 0.22, damage: 1.25, speed: 1.08 },
  hardcore: { accuracy: 0.93, reaction: 0.14, damage: 1.6, speed: 1.15 },
};

function steerAround(physics, from, to, actor) {
  const dx = to.x - from.x, dz = to.z - from.z;
  const dist = Math.hypot(dx, dz) || 1;
  const dirX = dx / dist, dirZ = dz / dist;
  // Probe forward, then fan out around obstacles
  const angles = [0, 0.45, -0.45, 0.95, -0.95, 1.5, -1.5, 2.1, -2.1];
  for (const a of angles) {
    const ca = Math.cos(a), sa = Math.sin(a);
    const px = dirX * ca - dirZ * sa;
    const pz = dirX * sa + dirZ * ca;
    if (!physics.isBlocked(from.x + px * 1.15, from.z + pz * 1.15, actor.radius + 0.08, from.y)) {
      return [px, pz];
    }
  }
  return [dirX, dirZ];
}

export class AIDirector {
  constructor(world, combat, audio, settings) {
    this.world = world;
    this.physics = world.physics;
    this.combat = combat;
    this.audio = audio;
    this.settings = settings;
    this.navTick = 0;
  }
  get diff() { return DIFFICULTY[this.settings.get('difficulty')] || DIFFICULTY.regular; }

  update(dt, actors, player, time, mode) {
    const alive = actors.filter((a) => !a.dead);
    for (const actor of actors) {
      if (actor.dead) {
        actor.deadT += dt;
        actor.updateAnim(dt, 0);
        continue;
      }
      if (actor.isDummy) { actor.updateAnim(dt, 0); continue; }
      if (actor.zombieType) this.updateZombie(actor, dt, alive, player, time);
      else this.updateSoldier(actor, dt, alive, player, time, mode);
    }
  }

  moveActor(actor, dirX, dirZ, speed, dt) {
    // Separation from other actors
    let sx = 0, sz = 0;
    for (const o of this.world.actors || []) {
      if (o === actor || o.dead) continue;
      const dx = actor.pos.x - o.pos.x, dz = actor.pos.z - o.pos.z;
      const d2 = dx * dx + dz * dz;
      const minD = actor.radius + o.radius + 0.22;
      if (d2 > 0.0001 && d2 < minD * minD) {
        const d = Math.sqrt(d2);
        sx += dx / d * (minD - d) * 1.6;
        sz += dz / d * (minD - d) * 1.6;
      }
    }
    const mx = (dirX * speed + sx * 2) * dt;
    const mz = (dirZ * speed + sz * 2) * dt;
    this.physics.moveCylinder(actor.pos, mx, 0, mz, actor.radius, actor.height);
    actor.horizontalSpeed = Math.hypot(mx, mz) / Math.max(dt, 0.001);
  }

  /** Zombie pursuit, flanking around cover, melee attack, groans */
  updateZombie(z, dt, alive, player, time) {
    const d = this.diff;
    z.attackCooldown = Math.max(0, z.attackCooldown - dt);
    z.groanT -= dt;
    if (z.groanT <= 0) {
      z.groanT = rand(5, 13);
      if (z.pos.distanceTo(player.pos) < 24) this.audio.zombieGroan([z.pos.x, z.pos.y + 1.3, z.pos.z], z.zombieType === 'brute');
    }
    let target = player;
    if (player.dead || (target && target.pos.distanceTo(z.pos) > 30)) {
      let best = null, bd = Infinity;
      for (const a of alive) {
        if (a.team === 'zombie') continue;
        const dd = a.pos.distanceTo(z.pos);
        if (dd < bd) { bd = dd; best = a; }
      }
      if (best) target = best;
    }
    if (!target) { z.updateAnim(dt, 0); return; }

    const dist = z.pos.distanceTo(target.pos);
    const [dx, dz] = steerAround(this.physics, z.pos, target.pos, z);
    const face = Math.atan2(-(target.pos.x - z.pos.x), -(target.pos.z - z.pos.z));
    z.yaw += wrapAngle(face - z.yaw) * Math.min(1, dt * 6);

    const speed = z.zSpeed * d.speed * (z.hitFlash > 0 ? 0.65 : 1);
    if (dist > 1.35) {
      this.moveActor(z, dx, dz, speed, dt);
      z.updateAnim(dt, z.horizontalSpeed, z.zombieType === 'runner');
      // Brute heavy treads shake nearby bodycam (research step 9)
      if (z.zombieType === 'brute' && z.pos.distanceTo(player.pos) < 11) {
        player.bruteShake = Math.max(player.bruteShake || 0, clamp(1 - z.pos.distanceTo(player.pos) / 11, 0, 1) * 0.16);
      }
    } else {
      z.updateAnim(dt, 0);
      if (z.attackCooldown <= 0 && !target.dead) {
        z.attackCooldown = z.zombieType === 'runner' ? 0.85 : 1.15;
        this.combat.meleeAttack(z, target, z.zDamage * d.damage);
        z.playAnim('Punch', 0.1);
      }
    }
    z.hitFlash = Math.max(0, z.hitFlash - dt * 4);
  }

  /** TDM soldier tactics: advance, cover, engage, burst fire, reload */
  updateSoldier(b, dt, alive, player, time, mode) {
    const d = this.diff;
    b.fireCooldown = Math.max(0, b.fireCooldown - dt);
    b.calloutT -= dt;
    if (b.reloadT > 0) {
      b.reloadT -= dt;
      if (b.reloadT <= 0) { b.mag = b.stats.mag; b.reserve = Math.max(0, b.reserve - b.stats.mag); }
    }
    // Target selection: closest visible hostile
    let best = null, bestScore = Infinity;
    for (const other of alive) {
      if (other.team === b.team) continue;
      const dist = b.pos.distanceTo(other.pos);
      if (dist > 62) continue;
      const eyeA = [b.pos.x, b.pos.y + 1.5, b.pos.z];
      const eyeB = [other.pos.x, other.pos.y + (other.zombieType ? 1.3 : 1.45), other.pos.z];
      if (!this.physics.lineOfSight(eyeA, eyeB, 0.25)) continue;
      const score = dist + (other === player ? -6 : 0);
      if (score < bestScore) { bestScore = score; best = other; }
    }
    if (best !== b.target) { b.target = best; b.reaction = d.reaction * rand(0.8, 1.3); }
    else b.reaction = Math.max(0, b.reaction - dt);

    let goal = b.goal;
    if (b.team === 'ally') {
      // Squad follows player, holds flanking offsets, and engages visible threats
      const idx = (b.id % 4);
      const off = [[-3.5, -3], [3.5, -3], [-4, 2.5], [4, 2.5]][idx];
      const yaw = player.yaw || 0;
      const c = Math.cos(yaw), s = Math.sin(yaw);
      const gx = player.pos.x + off[0] * c - off[1] * s;
      const gz = player.pos.z + off[0] * s + off[1] * c;
      const [nx, nz] = this.physics.nudgeClear(gx, gz, b.radius);
      goal = new THREE.Vector3(nx, 0, nz);
    } else {
      // Enemies push toward player / nearest ally, using cover points
      const anchor = player.dead ? b.pos : player.pos;
      if (b.aiState === 'cover' && b.cover) {
        goal = new THREE.Vector3(...b.cover);
      } else {
        const a = b.id * 2.39;
        const [nx, nz] = this.physics.nudgeClear(anchor.x + Math.cos(a) * 9, anchor.z + Math.sin(a) * 9, b.radius);
        goal = new THREE.Vector3(nx, 0, nz);
      }
    }

    let dirX = 0, dirZ = 0, moveSpeed = 0;
    const distGoal = b.pos.distanceTo(goal);
    const distTarget = best ? b.pos.distanceTo(best.pos) : 999;
    const engaged = best && b.reaction <= 0;
    const wantHold = engaged && distTarget < 24;

    if (wantHold) {
      // Strafe / micro-adjust around cover while shooting
      const dx = best.pos.x - b.pos.x, dz = best.pos.z - b.pos.z;
      const len = Math.hypot(dx, dz) || 1;
      dirX = -dz / len * b.strafeDir;
      dirZ = dx / len * b.strafeDir;
      moveSpeed = distTarget < 7 ? 1.2 : 1.9;
      if (Math.random() < dt * 0.35) b.strafeDir *= -1;
    } else if (distGoal > 1.6) {
      const [sx, sz] = steerAround(this.physics, b.pos, goal, b);
      dirX = sx; dirZ = sz;
      moveSpeed = (b.team === 'ally' && distGoal > 14 ? 4.3 : 3.1) * d.speed;
    }
    if (moveSpeed > 0) this.moveActor(b, dirX, dirZ, moveSpeed, dt);
    else b.horizontalSpeed = damp(b.horizontalSpeed, 0, 10, dt);

    // Face target or movement direction
    const lookAt = best || (moveSpeed > 0 ? goal : null);
    if (lookAt) {
      const face = Math.atan2(-(lookAt.x - b.pos.x), -(lookAt.z - b.pos.z));
      b.yaw += wrapAngle(face - b.yaw) * Math.min(1, dt * 9);
    }
    b.updateAnim(dt, b.horizontalSpeed, moveSpeed > 3.6);

    // Shooting
    if (engaged && distTarget < 55) {
      const aim = [best.pos.x, best.pos.y + (best.zombieType ? 1.25 : 1.35), best.pos.z];
      const from = [b.pos.x, b.pos.y + 1.45, b.pos.z];
      if (b.burstLeft > 0 && b.fireCooldown <= 0) {
        b.burstLeft--;
        b.fireCooldown = 60 / b.stats.rpm;
        const spread = clamp((1 - d.accuracy) * 0.08 + distTarget * 0.0009, 0.004, 0.12);
        this.combat.fireNPC(b, from, aim, spread, d.damage);
      } else if (b.burstLeft <= 0 && b.fireCooldown <= 0) {
        b.burstDelay -= dt;
        if (b.burstDelay <= 0) {
          b.burstLeft = Math.floor(rand(2, 6));
          b.burstDelay = rand(0.55, 1.5);
        }
      }
    }
    // Radio callouts
    if (best && b.calloutT <= 0 && b.team === 'ally') {
      b.calloutT = rand(8, 16);
      this.audio.radio([b.pos.x, b.pos.y + 1.4, b.pos.z]);
      this.settings.emit('callout', `${b.name}: CONTACT ${Math.round(distTarget)}M`);
    }
    b.hitFlash = Math.max(0, b.hitFlash - dt * 4);
  }
}
