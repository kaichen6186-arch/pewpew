import * as THREE from 'three';
import { Emitter, clamp, rand, pick } from '../core/utils.js';

export class Combat extends Emitter {
  constructor(world, audio, fx, settings, profile) {
    super();
    this.world = world;
    this.physics = world.physics;
    this.audio = audio;
    this.fx = fx;
    this.settings = settings;
    this.profile = profile;
    this.projectiles = [];
    this.grenades = [];
    this.barrels = [];
  }
  /** Main ballistic routine; hitscan with spread, falloff, penetration and headshots */
  firePlayer(player, rig, viewmodel, ctx) {
    const w = player.weaponDef;
    if (player.dead || player.reloadT > 0 || player.fireCooldown > 0) return false;
    const a = player.currentAmmo;
    if (a.mag <= 0) {
      player.fireCooldown = 0.25;
      this.audio.click();
      if (this.settings.get('autoReload')) player.startReload(this.audio);
      return false;
    }
    if (w.class === 'melee') return this.playerMelee(player, rig, viewmodel, ctx);

    a.mag--;
    player.fireCooldown = 60 / player.stats.rpm;
    this.profile.data.stats.shots++;

    const stats = player.stats;
    const cam = ctx.camera;
    const origin = cam.position.clone();
    const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(cam.quaternion);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(cam.quaternion);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(cam.quaternion);

    // Dynamic spread: ADS + crouch + stationary + perks
    const moving = Math.min(1, player.horizontalSpeed / 4);
    let spread = player.aiming ? stats.adsSpread : stats.spread;
    spread *= 1 + moving * (player.aiming ? 0.85 : 1.35) * (player.profile.loadout.perks.includes('deadeye') ? 0.55 : 1);
    if (player.crouching) spread *= 0.72;
    spread += player.recoilSpread;
    player.recoilSpread = Math.min(0.035, player.recoilSpread + stats.recoil * 0.32);

    const pellets = stats.pellets;
    let hitAny = false, headshotAny = false, killedAny = 0;
    for (let p = 0; p < pellets; p++) {
      const dir = forward.clone()
        .addScaledVector(right, (Math.random() - 0.5) * 2 * spread)
        .addScaledVector(up, (Math.random() - 0.5) * 2 * spread)
        .normalize();
      const res = this.traceBullet(origin, dir, stats.range, 'player', stats.penetration, stats.damage);
      const end = origin.clone().addScaledVector(dir, res.dist);
      this.fx.spawnTracer(viewmodel.getMuzzleWorld(), end, true);
      if (res.hit) {
        hitAny = true;
        if (res.headshot) headshotAny = true;
        if (res.killed) killedAny++;
      }
    }
    if (hitAny) {
      this.profile.recordShot(true, headshotAny);
      this.audio.hitmarker(headshotAny);
      ctx.onHit?.(headshotAny, killedAny);
    } else this.profile.recordShot(false, false);

    if (stats.explosive) {
      const res = this.traceBullet(origin, forward, stats.range, 'player', 0, 0);
      const end = origin.clone().addScaledVector(forward, res.dist);
      this.explode([end.x, end.y, end.z], stats.explosive, stats.damage, 'ally', ctx, player);
    }

    // Weapon feedback
    const flashScale = stats.flashScale;
    viewmodel.fire(flashScale, 60 / stats.rpm);
    this.fx.spawnMuzzleSmoke(viewmodel.getMuzzleWorld(), forward);
    this.fx.spawnShell(viewmodel.getMuzzleWorld(), right, up, forward);
    this.audio.shellCasing([origin.x, origin.y, origin.z]);
    this.audio.playGunshot(w.sound, null, { gain: stats.soundGain * stats.soundScale, suppressed: stats.soundScale < 0.6 });
    const pitchKick = stats.recoil * (player.aiming ? 0.72 : 1.0) * (player.crouching ? 0.8 : 1);
    rig.addRecoil(pitchKick, rand(-stats.recoilH, stats.recoilH));
    rig.addShake(pitchKick * 3.5);
    ctx.onShot?.();
    return true;
  }

  /** Trace a ray against world geometry and actors; apply damage to first actor hit */
  traceBullet(origin, dir, maxDist, team, penetration = 0, damage = 30, sourcePos = null) {
    // World hit
    const wall = this.physics.raycast(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, maxDist, false);
    let wallDist = wall ? wall.dist : maxDist;
    // Actor hit (all actors, including same team to prevent shooting through teammates)
    let best = null;
    for (const actor of this.world.actors || []) {
      if (actor.dead) continue;
      if (team === 'player' && actor.team === 'ally' && actor !== this.playerRef) {
        // Friendly fire reduced but still blocks bullets
      }
      const h = actor.rayHit(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, wallDist);
      if (h && (!best || h.dist < best.dist)) best = h;
    }
    if (best && (!wall || best.dist < wall.dist)) {
      let dmg = damage;
      const dist = best.dist;
      const falloffStart = this.playerRef?.stats?.falloff || 30;
      const falloffEnd = this.playerRef?.stats?.range || 70;
      if (dist > falloffStart) dmg *= clamp(1 - (dist - falloffStart) / (falloffEnd - falloffStart) * 0.55, 0.45, 1);
      if (best.headshot) dmg *= 2.35;
      if (best.actor.team === 'ally' && this.playerRef && best.actor !== this.playerRef) dmg *= 0.25;
      const killed = this.applyDamage(best.actor, dmg, best.headshot, team, sourcePos);
      this.fx.spawnImpact(best.point, [dir.x * -1, dir.y * -1, dir.z * -1], 'flesh', true);
      this.audio.impact('flesh', best.point);
      return { hit: true, headshot: best.headshot, killed, dist: best.dist, point: best.point, actor: best.actor };
    }
    if (wall) {
      const mat = wall.box.material || 'concrete';
      this.fx.spawnImpact(wall.point, wall.normal, mat, false);
      this.audio.impact(mat === 'metal' || mat === 'vehicle' ? 'metal' : 'concrete', wall.point);
      // Explosive barrels
      if (wall.box.tag === 'barrel_explosive') {
        wall.box.tag = 'barrel_exploded';
        this.explode(wall.point, 5.2, 165, team, this.lastCtx, null);
      }
      // Penetration through thin cover with high-pen rounds
      if (penetration > 0.65 && !wall.box.shootThrough) {
        const thickness = Math.min(
          wall.box.max[0] - wall.box.min[0],
          wall.box.max[1] - wall.box.min[1],
          wall.box.max[2] - wall.box.min[2],
        );
        if (thickness < 0.32) {
          const o2 = new THREE.Vector3(
            wall.point[0] + dir.x * (thickness + 0.05),
            wall.point[1] + dir.y * (thickness + 0.05),
            wall.point[2] + dir.z * (thickness + 0.05),
          );
          const sub = this.traceBullet(o2, dir, maxDist - wall.dist - thickness, team, penetration * 0.5, damage * 0.6, sourcePos);
          // Distances from the recursive call are measured from o2; rebase them onto the shooter's origin
          const offset = wall.dist + thickness + 0.05;
          return { ...sub, dist: sub.dist + offset };
        }
      }
      return { hit: false, dist: wall.dist, point: wall.point };
    }
    return { hit: false, dist: maxDist, point: [origin.x + dir.x * maxDist, origin.y + dir.y * maxDist, origin.z + dir.z * maxDist] };
  }

  /** Apply damage to an actor or the player; returns true if killed */
  applyDamage(target, amount, headshot, sourceTeam, sourcePos = null) {
    if (target.dead) return false;
    let dmg = amount;
    if (target.armor > 0) {
      const absorbed = Math.min(target.armor, dmg * 0.55);
      target.armor -= absorbed;
      dmg -= absorbed;
    }
    target.hp -= dmg;
    target.hitFlash = 1;
    target.lastDamageT = this.lastCtx?.time || 0;
    if (target === this.playerRef) {
      target.damageFlash = Math.min(1, target.damageFlash + clamp(amount / 45, 0.15, 0.9));
      this.emit('playerDamaged', { amount, sourcePos });
      this.audio.hurt();
      this.lastCtx?.rig?.addShake(clamp(amount / 35, 0.15, 0.9));
      if (target.hp <= 0) this.killActor(target, headshot, sourceTeam, sourcePos);
      return target.dead;
    }
    if (target.hp <= 0) this.killActor(target, headshot, sourceTeam, sourcePos);
    return target.dead;
  }

  killActor(actor, headshot, sourceTeam, sourcePos = null) {
    if (actor.dead) return;
    actor.dead = true;
    actor.hp = 0;
    actor.deadT = 0;
    const killer = sourceTeam === 'player' || sourceTeam === 'ally' ? 'ally' : 'enemy';
    this.emit('kill', { victim: actor.name || (actor.team === 'zombie' ? 'INFECTED' : 'OPERATOR'),
      victimTeam: actor.team, headshot, killer, actor, sourcePos });
    if (actor === this.playerRef) {
      this.emit('playerDeath', { headshot });
      return;
    }
    // Bonus ammo for scavenger perk
    if (killer === 'ally' && this.playerRef?.profile.loadout.perks.includes('scavenger')) {
      const p = this.playerRef;
      const cur = p.currentAmmo;
      cur.reserve += Math.ceil(p.stats.mag * 0.3);
    }
    if (killer === 'ally') {
      this.playerRef.killStreak++;
      const xp = actor.zombieType === 'brute' ? 180 : actor.team === 'zombie' ? 45 : 120;
      this.profile.addXP(xp + (headshot ? 30 : 0));
      this.profile.addCredits(actor.team === 'zombie' ? 22 : 45);
      this.profile.updateContracts({ kills: 1, headshots: headshot ? 1 : 0 });
    }
  }

  /** Enemy/ally bot firing (inaccuracy scales with distance & difficulty) */
  fireNPC(bot, from, aim, spread, damageMult = 1) {
    const dir = new THREE.Vector3(aim[0] - from[0], aim[1] - from[1], aim[2] - from[2]).normalize();
    const right = new THREE.Vector3(-dir.z, 0, dir.x);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    const up = new THREE.Vector3().crossVectors(right, dir).normalize();
    const d = dir.clone().addScaledVector(right, rand(-spread, spread)).addScaledVector(up, rand(-spread, spread)).normalize();
    const res = this.traceBullet(new THREE.Vector3(...from), d, 65, bot.team, bot.stats.penetration, bot.stats.damage * damageMult, from);
    const end = new THREE.Vector3(...res.point);
    const muzzle = new THREE.Vector3(from[0], from[1] - 0.12, from[2]).addScaledVector(d, 0.55);
    this.fx.spawnTracer(muzzle, end, bot.team === 'ally');
    this.fx.spawnMuzzleSmoke(muzzle, d);
    this.audio.playGunshot(bot.stats.sound, from, { gain: 0.85, distance: from[0] && Math.hypot(from[0] - this.playerRef.pos.x, from[2] - this.playerRef.pos.z) });
    // Bullet whiz when passing near player
    if (!res.hit && !this.playerRef.dead) {
      const p = this.playerRef.eyePos;
      const px = p[0] - from[0], py = p[1] - from[1], pz = p[2] - from[2];
      const t = clamp(px * d.x + py * d.y + pz * d.z, 0, res.dist);
      const off = Math.hypot(px - d.x * t, py - d.y * t, pz - d.z * t);
      if (off < 0.85 && off > 0.1) this.audio.whiz([from[0] + d.x * t, from[1] + d.y * t, from[2] + d.z * t]);
    }
    if (res.killed) bot.kills = (bot.kills || 0) + 1;
    bot.mag--;
    if (bot.mag <= 0) bot.reloadT = bot.stats.reload;
  }

  playerMelee(player, rig, viewmodel, ctx) {
    player.fireCooldown = 0.55;
    this.audio._noiseBurst('weapons', 0.09, 0.005, 1600, null, 0.2);
    viewmodel.fire(0, 0.3);
    const origin = ctx.camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
    let best = null;
    for (const a of this.world.actors || []) {
      if (a.dead || a.team === 'ally') continue;
      const h = a.rayHit(origin.x, origin.y, origin.z, dir.x, dir.y, dir.z, 2.2);
      if (h && (!best || h.dist < best.dist)) best = h;
    }
    if (best) {
      const killed = this.applyDamage(best.actor, player.stats.damage * 3, false, 'player');
      this.fx.spawnImpact(best.point, [0, 1, 0], 'flesh', true);
      this.audio.hitmarker(false);
      ctx.onHit?.(false, killed ? 1 : 0);
    }
    return true;
  }

  meleeAttack(attacker, target, damage) {
    if (target.dead) return;
    this.applyDamage(target, damage, false, attacker.team, [attacker.pos.x, attacker.pos.y, attacker.pos.z]);
    if (target === this.playerRef) {
      this.audio.hurt();
      this.lastCtx?.rig?.addShake(0.5);
    }
  }

  throwFrag(player, rig, ctx) {
    if (player.frags <= 0 || player.dead) return false;
    player.frags--;
    const origin = ctx.camera.position.clone();
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(ctx.camera.quaternion);
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(0.065, 10, 8),
      new THREE.MeshStandardMaterial({ color: 0x40473a, roughness: 0.8, metalness: 0.4 }));
    mesh.position.copy(origin).addScaledVector(dir, 0.5);
    this.world.group.add(mesh);
    this.grenades.push({ mesh, vel: dir.multiplyScalar(14).add(new THREE.Vector3(0, 4.5, 0)), fuse: 2.2 });
    this.audio.reloadClick(1);
    return true;
  }

  explode(point, radius, damage, team, ctx, source) {
    if (!ctx) ctx = this.lastCtx;
    this.fx.spawnExplosion(point, radius);
    this.audio.explosion(point, Math.hypot(point[0] - this.playerRef.pos.x, point[2] - this.playerRef.pos.z));
    ctx?.rig?.addShake(clamp(1.4 - Math.hypot(point[0] - this.playerRef.pos.x, point[2] - this.playerRef.pos.z) / 18, 0, 1.4));
    for (const a of this.world.actors || []) {
      if (a.dead) continue;
      const d = a.pos.distanceTo(new THREE.Vector3(...point));
      if (d > radius) continue;
      const falloff = clamp(1 - d / radius, 0.15, 1);
      if (team === 'ally' && a.team === 'ally' && a !== this.playerRef) continue;
      const killed = this.applyDamage(a, damage * falloff, false, team, point);
      if (killed && (team === 'ally' || team === 'player')) ctx?.onHit?.(false, 1);
    }
    // Chain explosive barrels
    for (const b of this.physics.boxes) {
      if (b.tag !== 'barrel_explosive') continue;
      const cx = (b.min[0] + b.max[0]) / 2, cy = (b.min[1] + b.max[1]) / 2, cz = (b.min[2] + b.max[2]) / 2;
      if (Math.hypot(cx - point[0], cy - point[1], cz - point[2]) < radius) {
        b.tag = 'barrel_exploded';
        setTimeout(() => this.explode([cx, cy, cz], 5.2, 165, team, ctx, null), 120);
      }
    }
  }

  update(dt, ctx) {
    this.lastCtx = ctx;
    for (let i = this.grenades.length - 1; i >= 0; i--) {
      const g = this.grenades[i];
      g.fuse -= dt;
      g.vel.y -= 13 * dt;
      const p = g.mesh.position;
      const nx = p.x + g.vel.x * dt, ny = p.y + g.vel.y * dt, nz = p.z + g.vel.z * dt;
      const hit = this.physics.raycast(p.x, p.y, p.z, nx - p.x, ny - p.y, nz - p.z, Math.hypot(nx - p.x, ny - p.y, nz - p.z) + 0.08, true);
      if (hit) {
        p.set(...hit.point);
        const n = hit.normal;
        const dot = g.vel.x * n[0] + g.vel.y * n[1] + g.vel.z * n[2];
        g.vel.x = (g.vel.x - 2 * dot * n[0]) * 0.45;
        g.vel.y = (g.vel.y - 2 * dot * n[1]) * 0.45;
        g.vel.z = (g.vel.z - 2 * dot * n[2]) * 0.45;
      } else {
        p.set(nx, Math.max(0.065, ny), nz);
        if (p.y <= 0.065) { g.vel.y *= -0.4; g.vel.x *= 0.7; g.vel.z *= 0.7; }
      }
      if (g.fuse <= 0) {
        this.explode([p.x, p.y, p.z], 5.5, 180, 'ally', ctx, null);
        this.world.group.remove(g.mesh);
        this.grenades.splice(i, 1);
      }
    }
  }
}
