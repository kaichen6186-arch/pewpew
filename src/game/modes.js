import { clamp, rand, randInt, pick } from '../core/utils.js';
import { WEAPON_LIST, PRIMARY_IDS } from './weapons.js';

export const MODES = [
  { id: 'zombie', name: 'OUTBREAK', tag: 'PVE · WAVE SURVIVAL', desc: 'Hold Sector 07 against escalating waves of infected. Headshots are life.', icon: '☣' },
  { id: 'tdm', name: 'TEAM DEATHMATCH', tag: 'PVP · 4V4 BOTS', desc: 'You and a three-man fireteam versus hostile operators. First to 50 kills wins.', icon: '⚔' },
  { id: 'night', name: 'NIGHT RAID', tag: 'PVE · HARDCORE', desc: 'Blackout conditions. One life. Flashlight only. Survive 4 minutes.', icon: '☾' },
  { id: 'gungame', name: 'GUN GAME', tag: 'FFA · WEAPON LADDER', desc: 'Advance through 12 weapons — one kill per tier. Knife finishes the run.', icon: '▸' },
];

const GUN_LADDER = ['m9', 'mp5', 'pump', 'ak', 'm4', 'bullpup', 'battle', 'drumshot', 'dmr', 'lmg', 'sniper', 'knife'];

export class ModeController {
  constructor(ctx) {
    this.ctx = ctx;
    this.mode = null;
    this.ended = false;
    this.time = 0;
    this.score = 0;
    this.kills = 0;
    this.deaths = 0;
    this.headshots = 0;
    this.wave = 0;
    this.waveTimer = 0;
    this.spawnQueue = [];
    this.spawnTimer = 0;
    this.allyScore = 0;
    this.enemyScore = 0;
    this.respawnTimer = 0;
    this.gunIndex = 0;
  }
  start(id) {
    this.mode = id;
    this.ended = false;
    this.time = 0; this.score = 0; this.kills = 0; this.deaths = 0; this.headshots = 0;
    this.wave = 0; this.waveTimer = 0; this.spawnQueue = []; this.spawnTimer = 0;
    this.allyScore = 0; this.enemyScore = 0; this.respawnTimer = 0; this.gunIndex = 0;
    const { world, player, audio } = this.ctx;
    world.setNight(id === 'night');
    player.resetLoadout();
    player.vertVel = 0;
    audio.radio();
    if (id === 'zombie') this.nextWave();
    if (id === 'tdm') {
      this.ctx.spawnSquad();
      this.ctx.spawnEnemies(4);
    }
    if (id === 'night') {
      player.flashlightOn = true;
      this.spawnBurst(10);
    }
    if (id === 'gungame') {
      this.gunIndex = 0;
      this.equipLadderWeapon();
      this.ctx.spawnEnemies(4);
    }
    if (id === 'range') this.ctx.spawnRangeTargets();
  }
  nextWave() {
    this.wave++;
    const w = this.wave;
    const count = Math.min(34, 5 + w * 3);
    this.spawnQueue = [];
    for (let i = 0; i < count; i++) {
      let type = 'shambler';
      const r = Math.random();
      if (w >= 3 && r < 0.28) type = 'runner';
      if (w >= 4 && r < 0.12) type = 'brute';
      if (w >= 2 && r > 0.82) type = 'stalker';
      this.spawnQueue.push(type);
    }
    this.waveTimer = 0;
    this.ctx.profile.updateContracts({ waves: 1 });
    this.ctx.notify(`WAVE ${String(w).padStart(2, '0')} INBOUND`, 'HOSTILES DETECTED');
    this.ctx.audio.radio();
    // Wave bonus supply
    if (w > 1) {
      this.ctx.player.medkits = Math.min(4, this.ctx.player.medkits + 1);
      this.ctx.player.refillAmmo();
    }
  }
  spawnBurst(count) {
    for (let i = 0; i < count; i++) {
      this.spawnQueue.push(i % 5 === 0 ? 'brute' : i % 3 === 0 ? 'runner' : 'shambler');
    }
  }
  equipLadderWeapon() {
    const id = GUN_LADDER[this.gunIndex];
    this.ctx.player.slots[0] = id;
    this.ctx.player.slot = 0;
    this.ctx.player.ammo[id] = { mag: 999, reserve: 999 };
    this.ctx.player.fireMode = 'auto';
    this.ctx.onWeaponChange?.();
  }
  update(dt) {
    if (this.ended) return;
    this.time += dt;
    const { player, world, audio, notify } = this.ctx;

    // Spawn pacing for wave-based modes
    if (this.mode === 'zombie' || this.mode === 'night') {
      if (this.spawnQueue.length) {
        this.spawnTimer -= dt;
        const cap = this.mode === 'night' ? 16 : 18;
        const aliveZ = world.actors.filter((a) => a.zombieType && !a.dead).length;
        if (this.spawnTimer <= 0 && aliveZ < cap) {
          const type = this.spawnQueue.shift();
          this.ctx.spawnZombie(type);
          this.spawnTimer = this.mode === 'night' ? rand(0.9, 2.0) : rand(0.45, 1.25);
        }
      } else if (this.mode === 'zombie') {
        const aliveZ = world.actors.filter((a) => a.zombieType && !a.dead).length;
        if (aliveZ === 0) {
          this.waveTimer += dt;
          if (this.waveTimer > 5.0) this.nextWave();
        }
      }
      if (this.mode === 'night' && this.time >= 240) {
        this.end(true, 'EXTRACTION WINDOW HELD');
      }
    }
    if (this.mode === 'tdm') {
      // Keep enemy squad replenished
      const aliveE = world.actors.filter((a) => a.team === 'enemy' && !a.dead).length;
      const aliveA = world.actors.filter((a) => a.team === 'ally' && !a.dead).length;
      if (aliveE < Math.min(4, 2 + Math.floor(this.time / 45))) this.ctx.spawnEnemies(1);
      if (aliveA < 3) this.ctx.spawnAlly();
      if (this.allyScore >= 50) this.end(true, 'SECTOR SECURED');
      if (this.enemyScore >= 50) this.end(false, 'FIRETEAM OVERRUN');
      if (this.time >= 420) this.end(this.allyScore >= this.enemyScore, 'TIME EXPIRED');
    }
    if (this.mode === 'gungame' && this.time >= 420) this.end(false, 'TIME EXPIRED');

    // Respawn player in TDM / Gun Game
    if (player.dead && this.respawnTimer > 0) {
      this.respawnTimer -= dt;
      if (this.respawnTimer <= 0) {
        this.ctx.respawnPlayer();
        notify('REDEPLOYED', 'BACK IN THE FIGHT');
      }
    }
    // Health regeneration (not on hardcore night mode)
    // Regen must use the same game clock that stamps lastDamageT in combat
    const now = this.ctx.time ?? this.time;
    if (!player.dead && this.mode !== 'night' && now - player.lastDamageT > 6 && player.hp < player.maxHp) {
      player.hp = Math.min(player.maxHp, player.hp + 6.5 * dt);
    }
    if (!player.dead && player.hp < player.maxHp * 0.3 && Math.floor(this.time) % 2 === 0 && Math.random() < dt * 2) {
      audio.heartbeat(1);
    }
  }
  onKill(ev) {
    if (this.mode === 'range') return;
    const { notify, audio } = this.ctx;
    if (ev.killer === 'ally') {
      this.kills++;
      if (ev.headshot) this.headshots++;
      if (this.mode === 'zombie' || this.mode === 'night') {
        const base = ev.victimTeam === 'zombie' ? (ev.actor?.zombieType === 'brute' ? 250 : 100) : 150;
        this.score += base + (ev.headshot ? 50 : 0);
      }
      if (this.mode === 'tdm') this.allyScore++;
      if (this.mode === 'gungame') {
        this.gunIndex++;
        this.score += 100 + (ev.headshot ? 25 : 0);
        if (this.gunIndex >= GUN_LADDER.length) {
          this.end(true, 'WEAPON MASTER');
        } else {
          this.equipLadderWeapon();
          notify(`TIER ${this.gunIndex + 1} / ${GUN_LADDER.length}`, 'WEAPON ADVANCED');
        }
      }
    } else if (this.mode === 'tdm' && ev.victimTeam === 'ally') {
      this.enemyScore++;
    }
    if (ev.headshot && ev.killer === 'ally') notify('HEADSHOT', '+30 XP BONUS');
  }
  onPlayerDeath() {
    this.deaths++;
    this.ctx.audio?.tinnitus?.(0.6);
    if (this.mode === 'tdm' || this.mode === 'gungame') {
      this.respawnTimer = 3.5;
      this.ctx.notify('OPERATOR DOWN', 'REDEPLOY IN 3...');
    } else if (this.mode === 'night') {
      this.end(false, 'OPERATOR KIA');
    } else if (this.mode === 'zombie') {
      this.respawnTimer = 4.0;
      this.ctx.notify('OPERATOR DOWN', 'FIELD REVIVE IN 4...');
    }
  }
  end(win, reason = '') {
    if (this.ended) return;
    this.ended = true;
    const res = this.ctx.profile.recordMatch({
      mode: this.mode, kills: this.kills, deaths: this.deaths,
      headshots: this.headshots, score: this.score, waves: this.wave,
    });
    this.ctx.onMatchEnd?.({ win, reason, ...res });
  }
  getObjective() {
    if (this.mode === 'zombie') return this.spawnQueue.length ? `SURVIVE WAVE ${this.wave}` : 'CLEAR THE SECTOR';
    if (this.mode === 'tdm') return `ELIMINATE HOSTILES  ${this.allyScore} / 50`;
    if (this.mode === 'night') return `HOLD UNTIL EXTRACTION  ${Math.max(0, Math.ceil(240 - this.time))}s`;
    if (this.mode === 'gungame') return `WEAPON TIER ${this.gunIndex + 1} / ${GUN_LADDER.length}`;
    if (this.mode === 'range') return 'FIRE RANGE // FREE PRACTICE';
    return '';
  }
  getHUDStats() {
    return {
      mode: this.mode, score: this.score, kills: this.kills, headshots: this.headshots,
      wave: this.wave, allyScore: this.allyScore, enemyScore: this.enemyScore,
      time: this.time, objective: this.getObjective(),
    };
  }
}
