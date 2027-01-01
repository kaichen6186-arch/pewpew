import { Emitter, clamp } from './utils.js';
import { WEAPONS, ATTACHMENTS, PERKS } from '../game/weapons.js';

const KEY = 'sector07.profile.v1';

const RANKS = [
  'RECRUIT', 'PRIVATE', 'PRIVATE FIRST CLASS', 'CORPORAL', 'SERGEANT',
  'STAFF SERGEANT', 'MASTER SERGEANT', 'LIEUTENANT', 'CAPTAIN', 'MAJOR',
  'LIEUTENANT COLONEL', 'COLONEL', 'BRIGADIER', 'MAJOR GENERAL', 'OPERATOR',
];

const DEFAULT = () => ({
  credits: 1500,
  xp: 0,
  level: 1,
  ownedWeapons: ['m9', 'm4', 'knife'],
  ownedAttachments: [],
  ownedPerks: [],
  loadouts: [
    { primary: 'm4', secondary: 'm9', attachments: { m4: {}, m9: {} }, perks: [], gear: { medkit: 2, armor: 1, frag: 1 } },
    { primary: 'ak', secondary: 'm9', attachments: { ak: {}, m9: {} }, perks: [], gear: { medkit: 2, armor: 1, frag: 1 } },
  ],
  activeLoadout: 0,
  stats: { kills: 0, deaths: 0, headshots: 0, shots: 0, hits: 0, waves: 0, tdms: 0, bestWave: 0, bestScore: 0, playtime: 0 },
  contracts: [],
  contractDay: '',
});

const XP_PER_LEVEL = (lvl) => Math.floor(600 + (lvl - 1) * 220 + (lvl - 1) ** 2 * 40);

export class Profile extends Emitter {
  constructor() {
    super();
    this.data = DEFAULT();
    this.load();
    this.checkContracts();
  }
  get level() { return this.data.level; }
  get rank() { return RANKS[Math.min(RANKS.length - 1, Math.floor((this.data.level - 1) / 3))]; }
  get xpToNext() { return XP_PER_LEVEL(this.data.level); }
  get loadout() { return this.data.loadouts[this.data.activeLoadout]; }

  load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      this.data = { ...DEFAULT(), ...p };
      this.data.stats = { ...DEFAULT().stats, ...(p.stats || {}) };
      if (!Array.isArray(this.data.loadouts) || this.data.loadouts.length < 2) this.data.loadouts = DEFAULT().loadouts;
    } catch { /* keep defaults */ }
  }
  save() {
    try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch { /* quota */ }
    this.emit('change');
  }
  addXP(amount) {
    this.data.xp += Math.round(amount);
    let leveled = 0;
    while (leveled < 100 && this.data.xp >= XP_PER_LEVEL(this.data.level) && Number.isFinite(XP_PER_LEVEL(this.data.level))) {
      this.data.xp -= XP_PER_LEVEL(this.data.level);
      this.data.level++;
      this.data.credits += 250 + this.data.level * 50;
      leveled++;
    }
    if (leveled) this.emit('levelup', this.data.level);
    return leveled;
  }
  addCredits(amount) { this.data.credits = Math.max(0, this.data.credits + Math.round(amount)); }
  canBuy(kind, id) {
    const entry = this.findEntry(kind, id);
    if (!entry) return false;
    if ((entry.unlock || 1) > this.data.level) return false;
    if (this.owns(kind, id)) return false;
    return this.data.credits >= entry.price;
  }
  findEntry(kind, id) {
    if (kind === 'weapon') return WEAPONS[id];
    if (kind === 'perk') return PERKS.find((p) => p.id === id);
    if (kind === 'attachment') for (const list of Object.values(ATTACHMENTS)) { const a = list.find((x) => x.id === id); if (a) return a; }
    return null;
  }
  attachmentSlot(id) {
    for (const [slot, list] of Object.entries(ATTACHMENTS)) if (list.some((x) => x.id === id)) return slot;
    return null;
  }
  owns(kind, id) {
    if (kind === 'weapon') return this.data.ownedWeapons.includes(id);
    if (kind === 'perk') return this.data.ownedPerks.includes(id);
    if (kind === 'attachment') return this.data.ownedAttachments.includes(id);
    return false;
  }
  buy(kind, id) {
    if (!this.canBuy(kind, id)) return false;
    const entry = this.findEntry(kind, id);
    this.data.credits -= entry.price;
    if (kind === 'weapon') this.data.ownedWeapons.push(id);
    else if (kind === 'perk') this.data.ownedPerks.push(id);
    else this.data.ownedAttachments.push(id);
    this.save();
    return true;
  }
  equipWeapon(slot, id) {
    if (!this.owns('weapon', id)) return false;
    this.loadout[slot === 'secondary' ? 'secondary' : 'primary'] = id;
    if (!this.loadout.attachments[id]) this.loadout.attachments[id] = {};
    this.save();
    return true;
  }
  equipPerk(id) {
    if (!this.owns('perk', id)) return false;
    const perks = this.loadout.perks;
    const idx = perks.indexOf(id);
    if (idx >= 0) perks.splice(idx, 1);
    else if (perks.length < 3) perks.push(id);
    else perks[2] = id;
    this.save();
    return true;
  }
  toggleAttachment(weaponId, slot, attId) {
    const lo = this.loadout;
    if (!lo.attachments[weaponId]) lo.attachments[weaponId] = {};
    const cur = lo.attachments[weaponId][slot];
    if (cur === attId) delete lo.attachments[weaponId][slot];
    else if ((this.findEntry('attachment', attId)?.unlock || 1) <= this.data.level || this.owns('attachment', attId)) {
      lo.attachments[weaponId][slot] = attId;
    }
    this.save();
  }
  recordMatch({ mode, kills, deaths, headshots, score, waves }) {
    const s = this.data.stats;
    s.kills += kills; s.deaths += deaths; s.headshots += headshots;
    if (mode === 'zombie') { s.waves++; s.bestWave = Math.max(s.bestWave, waves || 0); }
    if (mode === 'tdm') s.tdms++;
    s.bestScore = Math.max(s.bestScore, score || 0);
    const credits = 120 + kills * 28 + headshots * 15 + (waves || 0) * 220 + Math.floor((score || 0) * 4);
    const xp = 200 + kills * 45 + headshots * 25 + (waves || 0) * 350 + (score || 0) * 5;
    this.addCredits(credits);
    this.addXP(xp);
    this.updateContracts({ kills, headshots, mode, waves });
    this.save();
    return { credits, xp };
  }
  recordShot(hit, headshot) {
    this.data.stats.shots++;
    if (hit) this.data.stats.hits++;
    if (headshot) this.data.stats.headshots++;
  }
  checkContracts() {
    const today = new Date().toISOString().slice(0, 10);
    if (this.data.contractDay === today && this.data.contracts?.length) return;
    const templates = [
      { id: 'kills20', text: 'Eliminate 20 hostiles', stat: 'kills', target: 20, reward: 900, xp: 600 },
      { id: 'hs8', text: 'Land 8 headshots', stat: 'headshots', target: 8, reward: 1100, xp: 750 },
      { id: 'wave4', text: 'Reach wave 4 in Outbreak', stat: 'waves', target: 4, reward: 1400, xp: 900 },
      { id: 'kills40', text: 'Eliminate 40 hostiles', stat: 'kills', target: 40, reward: 1800, xp: 1200 },
      { id: 'hs15', text: 'Land 15 headshots', stat: 'headshots', target: 15, reward: 1900, xp: 1300 },
      { id: 'tdm2', text: 'Complete 2 Team Deathmatch ops', stat: 'tdms', target: 2, reward: 1500, xp: 1000 },
    ];
    const shuffled = templates.sort(() => Math.random() - 0.5).slice(0, 3);
    this.data.contractDay = today;
    this.data.contracts = shuffled.map((c) => ({ ...c, progress: 0, done: false }));
    this.save();
  }
  updateContracts(delta) {
    for (const c of this.data.contracts) {
      if (c.done) continue;
      if (delta[c.stat]) c.progress = clamp(c.progress + delta[c.stat], 0, c.target);
      if (c.progress >= c.target) {
        c.done = true;
        this.addCredits(c.reward);
        this.addXP(c.xp);
        this.emit('contract', c);
      }
    }
  }
  reset() { this.data = DEFAULT(); this.save(); }
}
