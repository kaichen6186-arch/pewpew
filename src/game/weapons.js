// Weapon catalog. Models: Sint3D Arsenal (CC BY 4.0), by Sint.fyi.
// Ballistics are tuned for tactical, readable bodycam combat.

const base = {
  auto: true,
  fireModes: ['auto', 'semi'],
  pellets: 1,
  spread: 0.014,
  adsSpread: 0.0035,
  recoil: 0.016,
  recoilH: 0.005,
  range: 55,
  falloff: 28,
  penetration: 0.25,
  reload: 2.1,
  moveSpeed: 1.0,
  adsFov: 1.28,
  muzzleScale: 1.0,
  adsTime: 0.24,
  equipTime: 0.42,
  sound: 'rifle',
  soundGain: 1.0,
  allowed: ['optic', 'muzzle', 'underbarrel', 'magazine', 'ammo'],
};

const defs = [
  { id: 'm9', name: 'M9 SERVICE', model: 'service-pistol', class: 'pistol', caliber: '9×19mm', tier: 1,
    price: 0, unlock: 1, damage: 34, rpm: 420, mag: 15, reserve: 75, auto: false, fireModes: ['semi'],
    spread: 0.013, adsSpread: 0.0028, recoil: 0.022, recoilH: 0.006, range: 42, falloff: 18, reload: 1.55,
    sound: 'pistol', adsFov: 1.35, moveSpeed: 1.08, muzzleScale: 0.6, adsTime: 0.16,
    stats: [42, 52, 68, 46, 92], desc: 'Standard-issue sidearm. Reliable, fast to draw, accurate at close quarters.' },

  { id: 'whisper9', name: 'WHISPER-9', model: 'suppressed-pistol', class: 'pistol', caliber: '9×19mm SUB', tier: 2,
    price: 1100, unlock: 2, damage: 31, rpm: 400, mag: 15, reserve: 75, auto: false, fireModes: ['semi'],
    spread: 0.012, adsSpread: 0.0025, recoil: 0.015, recoilH: 0.004, range: 48, falloff: 22, reload: 1.6,
    sound: 'suppressed', soundGain: 0.48, adsFov: 1.35, moveSpeed: 1.08, muzzleScale: 0.35, adsTime: 0.16,
    allowed: ['optic', 'magazine', 'ammo'],
    stats: [38, 50, 75, 52, 92], desc: 'Integrally suppressed sidearm. Low acoustic signature, minimal flash.' },

  { id: 'deagle', name: '.50 HAND CANNON', model: 'hand-cannon', class: 'pistol', caliber: '.50 AE', tier: 3,
    price: 1900, unlock: 4, damage: 72, rpm: 210, mag: 7, reserve: 42, auto: false, fireModes: ['semi'],
    spread: 0.017, adsSpread: 0.003, recoil: 0.055, recoilH: 0.012, range: 60, falloff: 26, reload: 1.95,
    penetration: 0.55, sound: 'revolver', soundGain: 1.25, adsFov: 1.32, moveSpeed: 1.0, muzzleScale: 1.2, adsTime: 0.22,
    stats: [86, 28, 62, 65, 80], desc: 'Magnum handgun with serious stopping power and brutal recoil.' },

  { id: 'mp5', name: 'MP5 COMPACT', model: 'compact-submachine-gun', class: 'smg', caliber: '9×19mm', tier: 2,
    price: 1400, unlock: 2, damage: 26, rpm: 800, mag: 30, reserve: 150,
    spread: 0.018, adsSpread: 0.0045, recoil: 0.012, recoilH: 0.006, range: 38, falloff: 16, reload: 1.85,
    sound: 'smg', adsFov: 1.22, moveSpeed: 1.06, muzzleScale: 0.7,
    stats: [34, 84, 66, 40, 96], desc: 'Compact, controllable SMG built for tight corridor work.' },

  { id: 'vector', name: 'DRUM SMG', model: 'drum-submachine-gun', class: 'smg', caliber: '9×19mm', tier: 3,
    price: 2500, unlock: 5, damage: 24, rpm: 1050, mag: 50, reserve: 200,
    spread: 0.022, adsSpread: 0.006, recoil: 0.013, recoilH: 0.008, range: 34, falloff: 14, reload: 2.35,
    sound: 'smg2', adsFov: 1.2, moveSpeed: 1.02, muzzleScale: 0.68,
    stats: [32, 98, 54, 36, 94], desc: 'High-cyclic drum-fed SMG. Sustained fire in close quarters.' },

  { id: 'm4', name: 'M4 TACTICAL CARBINE', model: 'tactical-carbine', class: 'rifle', caliber: '5.56×45mm', tier: 1,
    price: 0, unlock: 1, damage: 34, rpm: 720, mag: 30, reserve: 150,
    spread: 0.014, adsSpread: 0.003, recoil: 0.014, recoilH: 0.005, range: 65, falloff: 32, reload: 2.0,
    sound: 'rifle', adsFov: 1.3, moveSpeed: 1.0, muzzleScale: 0.9,
    stats: [56, 78, 78, 74, 85], desc: 'Modular service carbine. Balanced, dependable, mission standard.' },

  { id: 'ak', name: 'AK-74 CLASSIC', model: 'classic-assault-rifle', class: 'rifle', caliber: '7.62×39mm', tier: 2,
    price: 2600, unlock: 3, damage: 43, rpm: 600, mag: 30, reserve: 150,
    spread: 0.017, adsSpread: 0.004, recoil: 0.023, recoilH: 0.008, range: 68, falloff: 34, reload: 2.25,
    penetration: 0.42, sound: 'ak', soundGain: 1.1, adsFov: 1.3, muzzleScale: 1.05,
    stats: [72, 66, 70, 76, 78], desc: 'Rugged intermediate-caliber rifle. Hard-hitting with a distinct kick.' },

  { id: 'bullpup', name: 'AUG BULLPUP', model: 'bullpup-rifle', class: 'rifle', caliber: '5.56×45mm', tier: 3,
    price: 2900, unlock: 4, damage: 36, rpm: 700, mag: 30, reserve: 150,
    spread: 0.012, adsSpread: 0.0026, recoil: 0.013, recoilH: 0.004, range: 72, falloff: 38, reload: 2.15,
    sound: 'rifle', adsFov: 1.45, moveSpeed: 1.0, muzzleScale: 0.9,
    stats: [58, 78, 86, 80, 82], desc: 'Compact bullpup with integrated optics. Excellent sight picture.' },

  { id: 'recon', name: 'RECON CARBINE', model: 'compact-rifle', class: 'rifle', caliber: '5.56×45mm', tier: 2,
    price: 2000, unlock: 3, damage: 33, rpm: 680, mag: 30, reserve: 120,
    spread: 0.0115, adsSpread: 0.0024, recoil: 0.012, recoilH: 0.004, range: 75, falloff: 42, reload: 1.95,
    sound: 'rifle', adsFov: 1.35, moveSpeed: 1.04, muzzleScale: 0.85,
    stats: [54, 74, 88, 84, 90], desc: 'Short, accurate patrol rifle for mobile operators.' },

  { id: 'battle', name: 'M14 BATTLE RIFLE', model: 'battle-rifle', class: 'rifle', caliber: '7.62×51mm', tier: 3,
    price: 3200, unlock: 5, damage: 56, rpm: 420, mag: 20, reserve: 100,
    spread: 0.016, adsSpread: 0.0028, recoil: 0.03, recoilH: 0.009, range: 90, falloff: 52, reload: 2.35,
    penetration: 0.6, sound: 'ak', soundGain: 1.15, adsFov: 1.5, muzzleScale: 1.1,
    stats: [82, 48, 82, 92, 70], desc: 'Full-power battle rifle. Punishing recoil, decisive at range.' },

  { id: 'dmr', name: 'M110 MARKSMAN', model: 'marksman-rifle', class: 'dmr', caliber: '7.62×51mm', tier: 4,
    price: 3900, unlock: 6, damage: 74, rpm: 280, mag: 20, reserve: 80, auto: false, fireModes: ['semi'],
    spread: 0.013, adsSpread: 0.0016, recoil: 0.032, recoilH: 0.007, range: 130, falloff: 95, reload: 2.4,
    penetration: 0.7, sound: 'marksman', soundGain: 1.15, adsFov: 1.95, muzzleScale: 1.1, adsTime: 0.32,
    stats: [88, 32, 94, 98, 62], desc: 'Semi-automatic precision rifle for overwatch and counter-sniping.' },

  { id: 'sniper', name: 'M24 BOLT ACTION', model: 'bolt-action-sniper', class: 'sniper', caliber: '.338 LM', tier: 4,
    price: 4800, unlock: 7, damage: 130, rpm: 48, mag: 5, reserve: 30, auto: false, fireModes: ['bolt'],
    spread: 0.026, adsSpread: 0.0007, recoil: 0.085, recoilH: 0.012, range: 220, falloff: 180, reload: 3.4,
    penetration: 0.95, sound: 'sniper', soundGain: 1.4, adsFov: 2.8, muzzleScale: 1.35, adsTime: 0.42,
    stats: [100, 12, 98, 100, 42], desc: 'Bolt-action anti-materiel precision rifle. One round, one answer.' },

  { id: 'pump', name: 'M870 PUMP SHOTGUN', model: 'pump-shotgun', class: 'shotgun', caliber: '12 GAUGE', tier: 2,
    price: 2100, unlock: 3, damage: 17, pellets: 9, rpm: 85, mag: 6, reserve: 36, auto: false, fireModes: ['pump'],
    spread: 0.068, adsSpread: 0.05, recoil: 0.075, recoilH: 0.016, range: 22, falloff: 9, reload: 2.65,
    penetration: 0.12, sound: 'shotgun', soundGain: 1.25, adsFov: 1.18, muzzleScale: 1.1, adsTime: 0.3,
    stats: [92, 22, 30, 20, 78], desc: 'Pump-action 12 gauge. Devastating in hallways and rooms.' },

  { id: 'drumshot', name: 'AA-12 DRUM SHOTGUN', model: 'drum-shotgun', class: 'shotgun', caliber: '12 GAUGE', tier: 4,
    price: 4100, unlock: 6, damage: 14, pellets: 8, rpm: 240, mag: 12, reserve: 48,
    spread: 0.082, adsSpread: 0.058, recoil: 0.062, recoilH: 0.018, range: 20, falloff: 8, reload: 3.1,
    penetration: 0.1, sound: 'shotgun', soundGain: 1.2, adsFov: 1.18, moveSpeed: 0.94, muzzleScale: 1.05,
    stats: [86, 72, 26, 18, 66], desc: 'Drum-fed automatic shotgun for clearing infected swarms.' },

  { id: 'bullshot', name: 'BULLPUP SHOTGUN', model: 'bullpup-shotgun', class: 'shotgun', caliber: '12 GAUGE', tier: 3,
    price: 3200, unlock: 5, damage: 19, pellets: 8, rpm: 110, mag: 8, reserve: 40, auto: false, fireModes: ['semi'],
    spread: 0.06, adsSpread: 0.045, recoil: 0.068, recoilH: 0.014, range: 26, falloff: 11, reload: 2.4,
    penetration: 0.15, sound: 'shotgun', soundGain: 1.2, adsFov: 1.24, muzzleScale: 1.0,
    stats: [90, 40, 34, 24, 76], desc: 'Semi-automatic compact 12 gauge with fast follow-up shots.' },

  { id: 'lmg', name: 'M249 SQUAD LMG', model: 'box-fed-machine-gun', class: 'lmg', caliber: '5.56×45mm', tier: 4,
    price: 4600, unlock: 8, damage: 38, rpm: 650, mag: 100, reserve: 200,
    spread: 0.021, adsSpread: 0.006, recoil: 0.018, recoilH: 0.009, range: 78, falloff: 44, reload: 4.6,
    penetration: 0.45, sound: 'lmg', soundGain: 1.1, adsFov: 1.35, moveSpeed: 0.86, muzzleScale: 1.15, adsTime: 0.4,
    stats: [68, 82, 62, 82, 48], desc: 'Box-fed squad automatic weapon. Lay down suppressive fire.' },

  { id: 'minigun', name: 'M134 ROTARY CANNON', model: 'rotary-gun', class: 'lmg', caliber: '7.62×51mm', tier: 5,
    price: 7600, unlock: 10, damage: 30, rpm: 1200, mag: 200, reserve: 200,
    spread: 0.032, adsSpread: 0.014, recoil: 0.011, recoilH: 0.007, range: 90, falloff: 50, reload: 5.8,
    penetration: 0.65, sound: 'lmg', soundGain: 1.3, adsFov: 1.2, moveSpeed: 0.72, muzzleScale: 1.5, adsTime: 0.5,
    stats: [70, 100, 40, 86, 28], desc: 'Six-barrel rotary cannon. Spins up to an unrelenting wall of lead.' },

  { id: 'gl', name: 'M203 40MM LAUNCHER', model: 'grenade-launcher', class: 'special', caliber: '40×46mm', tier: 5,
    price: 6000, unlock: 9, damage: 180, rpm: 45, mag: 1, reserve: 6, auto: false, fireModes: ['single'],
    spread: 0.006, adsSpread: 0.0015, recoil: 0.12, recoilH: 0.02, range: 120, falloff: 90, reload: 2.7,
    explosive: 4.5, sound: 'shotgun', soundGain: 1.15, adsFov: 1.45, moveSpeed: 0.84, muzzleScale: 1.4, adsTime: 0.32,
    allowed: ['optic', 'underbarrel'],
    stats: [100, 10, 85, 80, 46], desc: 'Single-shot 40mm grenade launcher. Area denial and hard targets.' },

  { id: 'knife', name: 'TACTICAL KNIFE', model: 'combat-knife', class: 'melee', caliber: 'MELEE', tier: 1,
    price: 0, unlock: 1, damage: 70, rpm: 110, mag: 0, reserve: 0, auto: false, fireModes: ['melee'],
    range: 2.2, falloff: 2, reload: 0, moveSpeed: 1.14, muzzleScale: 0, adsTime: 0.1, allowed: [],
    stats: [65, 55, 100, 0, 100], desc: 'Silent close-quarters backup. Fast movement.' },
];

export const WEAPONS = Object.fromEntries(defs.map((d) => [d.id, { ...base, ...d }]));
export const WEAPON_LIST = defs.map((d) => d.id);
export const PRIMARY_IDS = WEAPON_LIST.filter((id) => !['m9', 'whisper9', 'deagle', 'knife'].includes(id));
export const PISTOL_IDS = ['m9', 'whisper9', 'deagle'];

export const ATTACHMENTS = {
  optic: [
    { id: 'reddot', name: 'REFLEX RED DOT', price: 450, unlock: 1, adsFov: 0.96, adsTime: 0.92, desc: 'Fast target acquisition, 1× sight picture.' },
    { id: 'holo', name: 'HOLOGRAPHIC SIGHT', price: 750, unlock: 2, adsFov: 1.02, adsTime: 1.0, desc: 'Wide window holographic sight.' },
    { id: 'acog', name: '4× ACOG SCOPE', price: 1400, unlock: 5, adsFov: 1.55, adsTime: 1.25, desc: 'Magnified precision optic for mid-to-long range.' },
  ],
  muzzle: [
    { id: 'suppressor', name: 'SUPPRESSOR', price: 1200, unlock: 2, sound: 0.34, flash: 0.12, damage: 0.93, desc: 'Reduces report and muzzle flash; slight velocity loss.' },
    { id: 'compensator', name: 'MUZZLE BRAKE', price: 650, unlock: 2, recoil: 0.78, flash: 1.4, sound: 1.15, desc: 'Tames vertical climb, louder report.' },
    { id: 'flashhider', name: 'FLASH HIDER', price: 500, unlock: 1, flash: 0.45, desc: 'Cuts muzzle signature in low light.' },
  ],
  underbarrel: [
    { id: 'foregrip', name: 'VERTICAL FOREGRIP', price: 550, unlock: 2, recoil: 0.87, adsTime: 0.92, desc: 'Improved recoil control and aim speed.' },
    { id: 'laser', name: 'TACTICAL LASER', price: 700, unlock: 3, hipSpread: 0.75, desc: 'Tightens hip fire; visible beam in the dark.' },
    { id: ' flashlight', name: 'WEAPON LIGHT', price: 650, unlock: 2, light: true, desc: 'High-output weapon-mounted flashlight [T].' },
  ].map((a) => ({ ...a, id: a.id.trim() })),
  magazine: [
    { id: 'extmag', name: 'EXTENDED MAGAZINE', price: 800, unlock: 3, mag: 1.5, reload: 1.18, desc: '+50% capacity, slightly slower reload.' },
    { id: 'quickmag', name: 'QUICK-DRAW MAG', price: 600, unlock: 2, reload: 0.78, desc: '25% faster reloads.' },
  ],
  ammo: [
    { id: 'fmj', name: 'FMJ ROUNDS', price: 500, unlock: 1, penetration: 1.35, desc: 'Full metal jacket: better cover penetration.' },
    { id: 'ap', name: 'ARMOR-PIERCING', price: 1250, unlock: 4, penetration: 1.9, damage: 0.92, armor: 1.5, desc: 'Punches through body armor with slight damage loss.' },
    { id: 'hp', name: 'HOLLOW POINT', price: 900, unlock: 3, damage: 1.14, penetration: 0.7, desc: 'Maximum soft-target stopping power.' },
  ],
};

export const PERKS = [
  { id: 'quickhands', name: 'QUICK HANDS', price: 1200, unlock: 2, desc: '25% faster reloads and weapon swaps.' },
  { id: 'scavenger', name: 'SCAVENGER', price: 1400, unlock: 3, desc: 'Gain 30% bonus ammunition from kills.' },
  { id: 'thickskin', name: 'THICK SKIN', price: 1500, unlock: 3, desc: '+30 maximum health.' },
  { id: 'lightfoot', name: 'LIGHTFOOT', price: 1300, unlock: 2, desc: '+12% movement speed, quieter footsteps.' },
  { id: 'steadyaim', name: 'STEADY AIM', price: 1800, unlock: 4, desc: '25% less recoil and bodycam weapon sway.' },
  { id: 'combatmedic', name: 'COMBAT MEDIC', price: 1700, unlock: 4, desc: 'Medkits restore 40% more health.' },
  { id: 'deadeye', name: 'DEADEYE', price: 2100, unlock: 5, desc: '45% less spread while moving and +15% headshot damage.' },
];

export const GEAR = [
  { id: 'medkit', name: 'COMBAT MEDKIT', price: 350, unlock: 1, desc: 'Restores 55 health on use [H].' },
  { id: 'armor', name: 'BALLISTIC PLATE', price: 500, unlock: 1, desc: 'Adds 50 armor at spawn.' },
  { id: 'frag', name: 'M67 FRAG', price: 450, unlock: 1, desc: 'Frag grenade [G].' },
];

/** Compute final weapon stats with equipped attachments & perks */
export function resolveWeaponStats(weaponId, attachments = {}, perks = []) {
  const w = WEAPONS[weaponId] || WEAPONS.m4;
  const s = {
    damage: w.damage, rpm: w.rpm, mag: w.mag, reserve: w.reserve,
    spread: w.spread, adsSpread: w.adsSpread, recoil: w.recoil, recoilH: w.recoilH,
    range: w.range, falloff: w.falloff, penetration: w.penetration,
    reload: w.reload, adsFov: w.adsFov, adsTime: w.adsTime,
    soundGain: w.soundGain || 1, flashScale: 1, soundScale: 1,
    armorMult: 1, pellets: w.pellets || 1, explosive: w.explosive || 0,
    hasLight: false, optic: null, laser: false,
  };
  for (const [slot, attId] of Object.entries(attachments)) {
    const a = ATTACHMENTS[slot]?.find((x) => x.id === attId);
    if (!a) continue;
    if (a.adsFov) s.adsFov *= a.adsFov;
    if (a.adsTime) s.adsTime *= a.adsTime;
    if (a.sound && slot === 'muzzle') s.soundScale *= a.sound;
    if (a.soundGain && slot === 'muzzle') s.soundScale *= a.soundGain;
    if (a.flash) s.flashScale *= a.flash;
    if (a.damage) s.damage *= a.damage;
    if (a.recoil) { s.recoil *= a.recoil; s.recoilH *= a.recoil; }
    if (a.hipSpread) s.spread *= a.hipSpread;
    if (a.mag) { s.mag = Math.round(s.mag * a.mag); }
    if (a.reload) s.reload *= a.reload;
    if (a.penetration) s.penetration *= a.penetration;
    if (a.armor) s.armorMult *= a.armor;
    if (a.light) s.hasLight = true;
    if (slot === 'optic') s.optic = a.id;
    if (a.id === 'laser') s.laser = true;
  }
  if (perks.includes('quickhands')) s.reload *= 0.75;
  if (perks.includes('steadyaim')) { s.recoil *= 0.75; s.recoilH *= 0.75; }
  return s;
}
