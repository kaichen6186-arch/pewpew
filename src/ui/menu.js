import { WEAPONS, WEAPON_LIST, PRIMARY_IDS, PISTOL_IDS, ATTACHMENTS, PERKS, GEAR } from '../game/weapons.js';
import { MODES } from '../game/modes.js';
import { BIND_LABELS, QUALITY_PRESETS, DEFAULT_SETTINGS } from '../core/settings.js';
import { formatCode } from '../core/input.js';
import { fmtNum } from '../core/utils.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export class Menu {
  constructor(root, ctx) {
    this.root = root;
    this.ctx = ctx;
    this.screen = null;
    this.selectedMode = 'zombie';
    this.settingsTab = 'controls';
    this.shopTab = 'weapons';
    this.shopClass = 'all';
    this.captureAction = null;
    ctx.input.on('lock', (locked) => {
      if (!locked && this.screen === null && ctx.game?.state === 'playing') this.showPause();
    });
    window.addEventListener('keydown', (e) => {
      if (e.code !== 'Escape' || this.captureAction || !this.screen) return;
      if (this.screen === 'settings' || this.screen === 'shop') {
        this.ctx.audio.click();
        this.open(this.ctx.game.state === 'paused' ? 'pause' : 'main');
      } else if (this.screen === 'pause') {
        this.ctx.audio.click();
        this.close();
        this.ctx.onResume();
      }
    });
  }
  get active() { return this.screen !== null; }
  open(screen) {
    this.screen = screen;
    this.showScoreboard(false);
    this.root.classList.add('active');
    this.ctx.input.setUIFocus(true);
    this.ctx.input.exitLock();
    this.render();
  }
  close() {
    this.screen = null;
    this.root.classList.remove('active');
    this.root.innerHTML = '';
    this.ctx.input.setUIFocus(false);
  }
  toast(msg) {
    document.querySelector('.toast')?.remove();
    const t = document.createElement('div');
    t.className = 'toast'; t.textContent = msg;
    document.getElementById('app').appendChild(t);
    setTimeout(() => t.remove(), 2400);
  }
  render() {
    if (!this.screen) return;
    if (this.screen === 'main') this.renderMain();
    else if (this.screen === 'settings') this.renderSettings();
    else if (this.screen === 'shop') this.renderShop();
    else if (this.screen === 'pause') this.renderPause();
    else if (this.screen === 'end') this.renderEnd();
    else if (this.screen === 'scoreboard') this.renderScoreboard();
  }
  header(title, eyebrow = 'AXON SYSTEMS // SECTOR 07') {
    return `<div class="sheet-head"><div><div class="eyebrow">${eyebrow}</div><h2>${title}</h2></div>
      <button class="btn small" data-act="back">CLOSE [ESC]</button></div>`;
  }
  backTarget() { return this.screen === 'pause' ? 'pause' : this.screen === 'end' ? 'end' : 'main'; }

  renderMain() {
    const p = this.ctx.profile;
    const d = p.data;
    this.root.innerHTML = `
      <div class="overlay"></div>
      <div class="panel-left">
        <div class="eyebrow">AXON BODY-WORN CAMERA // LIVE FEED</div>
        <div class="brand">SECTOR <span>07</span></div>
        <div class="brand-sub">TACTICAL BODYCAM COMBAT SIMULATION</div>
        <div class="profile-strip">
          <div><div class="eyebrow">RANK · LVL ${p.level}</div><b>${p.rank}</b></div>
          <div style="text-align:right"><div class="eyebrow">CREDITS</div><b class="credits">${fmtNum(d.credits)} CR</b></div>
        </div>
        <div class="setting-group-title">SELECT OPERATION</div>
        <div class="mode-list">${MODES.map((m) => `
          <div class="mode-card ${this.selectedMode === m.id ? 'sel' : ''}" data-mode="${m.id}">
            <div class="mode-icon">${m.icon}</div>
            <div><div class="mode-name">${m.name}</div><div class="mode-tag">${m.tag}</div><div class="mode-desc">${m.desc}</div></div>
          </div>`).join('')}
        </div>
        <div style="margin-top:18px"><button class="btn primary" style="width:100%;font-size:18px;padding:14px" data-act="deploy">▶ DEPLOY TO SECTOR</button></div>
        <div class="setting-group-title">ACTIVE CONTRACTS</div>
        ${(d.contracts || []).map((c) => `<div class="contract ${c.done ? 'done' : ''}"><span>${c.done ? '✓ ' : ''}${esc(c.text)}</span><span>${c.progress}/${c.target} · ${c.reward} CR</span></div>`).join('')}
        <div class="nav-grid">
          <button class="nav-btn" data-act="shop">▸ ARMORY / SHOP</button>
          <button class="nav-btn" data-act="settings">▸ SETTINGS</button>
          <button class="nav-btn" data-act="range">▸ FIRE RANGE (FREE)</button>
          <button class="nav-btn" data-act="credits">▸ CREDITS / INFO</button>
        </div>
        <div class="foot-note">BEST WAVE ${d.stats.bestWave} · ${fmtNum(d.stats.kills)} KILLS · ${fmtNum(d.stats.headshots)} HEADSHOTS · ACCURACY ${d.stats.shots ? Math.round(d.stats.hits / d.stats.shots * 100) : 0}%</div>
      </div>`;
    this.bindMain();
  }
  bindMain() {
    this.root.querySelectorAll('[data-mode]').forEach((el) => el.onclick = () => {
      this.selectedMode = el.dataset.mode;
      this.ctx.audio.click();
      this.renderMain();
    });
    this.root.querySelector('[data-act="deploy"]').onclick = () => {
      this.ctx.audio.init(); this.ctx.audio.click();
      const mode = this.selectedMode;
      this.close();
      this.ctx.input.requestLock(); // synchronous, preserves browser user activation
      this.ctx.onDeploy(mode);
    };
    this.root.querySelector('[data-act="shop"]').onclick = () => { this.ctx.audio.click(); this.shopTab = 'weapons'; this.open('shop'); };
    this.root.querySelector('[data-act="settings"]').onclick = () => { this.ctx.audio.click(); this.open('settings'); };
    this.root.querySelector('[data-act="range"]').onclick = () => {
      this.ctx.audio.init(); this.close(); this.ctx.input.requestLock(); this.ctx.onDeploy('range');
    };
    this.root.querySelector('[data-act="credits"]').onclick = () => this.showCredits();
  }
  showCredits() {
    this.root.innerHTML = `<div class="overlay"></div><div class="panel-full"><div class="sheet" style="max-width:720px">
      ${this.header('CREDITS & TECHNICAL NOTES')}
      <div class="sheet-body" style="line-height:1.65;font-size:13px;color:#b9c0b8">
        <div class="setting-group-title">OPEN ASSETS</div>
        <p><b>Weapons:</b> Sint3D Arsenal by Sint.fyi — CC BY 4.0 (via inhabitants/sint-3d).</p>
        <p><b>Surfaces:</b> ambientCG PBR materials — CC0 1.0.</p>
        <p><b>Firearm recordings:</b> The Free Firearm Sound Library — CC0. <b>Footsteps:</b> Fantozzi's Footsteps — CC0.</p>
        <p><b>Character rigs & animations:</b> Quaternius — CC0 1.0.</p>
        <div class="setting-group-title">BODYCAM OPTICAL PIPELINE</div>
        <p>Wide 111° supersampled HDR target → 4× sub-frame shutter accumulation → equidistant fisheye with radial chromatic aberration and edge smear → clipped-highlight bloom pyramid → asynchronous log-luminance auto-exposure meter → sensor sharpening, hard white clip, cool grade, 30Hz coarse grain, readout lines, encoder blocks and image circle → chest-mounted damped spring camera rig with footfall impulses.</p>
        <p>Inspired by the public MIT technical write-up of Blendi Byl's <i>Quarantine</i>. Built from scratch in Three.js with no game engine.</p>
        <div class="setting-group-title">CONTROLS</div>
        <p>Full keybinding, graphics, audio and gameplay configuration available in Settings. Progress saves locally to this browser.</p>
      </div></div></div>`;
    this.root.querySelector('[data-act="back"]').onclick = () => { this.ctx.audio.click(); this.open('main'); };
  }

  renderShop() {
    const p = this.ctx.profile, d = p.data, lo = p.loadout;
    const tabs = [['weapons', 'WEAPONS'], ['attachments', 'ATTACHMENTS'], ['perks', 'PERKS'], ['loadout', 'LOADOUT']];
    let body = '';
    if (this.shopTab === 'weapons') {
      const classes = ['all', 'pistol', 'smg', 'rifle', 'dmr', 'sniper', 'shotgun', 'lmg', 'special'];
      body = `<div class="btn-row" style="margin-bottom:14px">${classes.map((c) =>
        `<button class="btn small ${this.shopClass === c ? 'primary' : ''}" data-class="${c}">${c.toUpperCase()}</button>`).join('')}</div>
        <div class="grid-3">${WEAPON_LIST.filter((id) => this.shopClass === 'all' || WEAPONS[id].class === this.shopClass).map((id) => {
          const w = WEAPONS[id];
          const owned = p.owns('weapon', id);
          const unlocked = (w.unlock || 1) <= p.level;
          const equipped = lo.primary === id || lo.secondary === id;
          const canBuy = p.canBuy('weapon', id);
          return `<div class="card ${equipped ? 'selected' : ''} ${!unlocked && !owned ? 'locked' : ''}">
            <div class="card-top"><div class="card-title">${w.name}</div><div class="card-price">${owned ? (equipped ? 'EQUIPPED' : 'OWNED') : fmtNum(w.price) + ' CR'}</div></div>
            <div class="card-meta">${w.class.toUpperCase()} · ${w.caliber} · TIER ${w.tier}${!unlocked && !owned ? ` · LVL ${w.unlock}` : ''}</div>
            ${w.stats.map((v, i) => `<div class="stat-row"><span>${['DMG','RPM','ACC','RNG','MOB'][i]}</span><div class="stat-track"><i style="width:${v}%"></i></div></div>`).join('')}
            <div class="card-desc">${w.desc}</div>
            <div class="item-actions">
              ${owned ? `<button class="btn small" data-equip="${id}">${lo.primary === id ? 'PRIMARY ✓' : 'EQUIP PRIMARY'}</button>
                         ${['pistol'].includes(w.class) ? `<button class="btn small" data-equip2="${id}">SIDEARM</button>` : ''}`
                     : `<button class="btn small ${canBuy ? 'primary' : ''}" data-buy="weapon:${id}" ${!canBuy ? 'disabled' : ''}>${unlocked ? 'PURCHASE' : 'LOCKED'}</button>`}
            </div></div>`;
        }).join('')}</div>`;
    } else if (this.shopTab === 'attachments') {
      const wid = lo.primary;
      body = `<div class="card" style="margin-bottom:14px"><div class="setting-group-title" style="margin:0 0 8px">CUSTOMIZING ${WEAPONS[wid].name}</div>
        <div class="btn-row">${PRIMARY_IDS.filter((id) => p.owns('weapon', id)).map((id) =>
          `<button class="btn small ${wid === id ? 'primary' : ''}" data-cust="${id}">${WEAPONS[id].name}</button>`).join('')}</div></div>
        <div class="grid-2">${Object.entries(ATTACHMENTS).map(([slot, list]) => `
          <div class="card"><div class="card-title" style="font-size:13px;color:var(--amber)">${slot.toUpperCase()}</div>
          ${list.map((a) => {
            const owned = p.owns('attachment', a.id);
            const on = (lo.attachments[wid] || {})[slot] === a.id;
            return `<div style="border-top:1px solid var(--line);padding:8px 0;display:flex;justify-content:space-between;align-items:center;gap:8px">
              <div><div style="font-size:13px;font-weight:700">${a.name}</div><div class="card-meta">${a.desc}</div></div>
              ${owned ? `<button class="btn small ${on ? 'primary' : ''}" data-att="${slot}:${a.id}">${on ? 'ON' : 'FIT'}</button>`
                      : `<button class="btn small ${p.canBuy('attachment', a.id) ? '' : ''}" data-buy="attachment:${a.id}" ${!p.canBuy('attachment', a.id) ? 'disabled' : ''}>${fmtNum(a.price)} CR</button>`}
            </div>`;
          }).join('')}</div>`).join('')}</div>`;
    } else if (this.shopTab === 'perks') {
      body = `<div class="eyebrow" style="margin-bottom:10px">EQUIP UP TO 3 PERKS · ACTIVE: ${lo.perks.length}/3</div>
        <div class="grid-3">${PERKS.map((k) => {
          const owned = p.owns('perk', k.id), on = lo.perks.includes(k.id);
          return `<div class="card ${on ? 'selected' : ''}">
            <div class="card-top"><div class="card-title">${k.name}</div><div class="card-price">${owned ? (on ? 'ACTIVE' : 'OWNED') : fmtNum(k.price) + ' CR'}</div></div>
            <div class="card-desc">${k.desc}${!owned && k.unlock > p.level ? ` <span style="color:var(--red)">[LVL ${k.unlock}]</span>` : ''}</div>
            <div class="item-actions">${owned ? `<button class="btn small ${on ? 'primary' : ''}" data-perk="${k.id}">${on ? 'REMOVE' : 'EQUIP'}</button>`
              : `<button class="btn small" data-buy="perk:${k.id}" ${!p.canBuy('perk', k.id) ? 'disabled' : ''}>PURCHASE</button>`}</div>
          </div>`;
        }).join('')}</div>`;
    } else {
      body = `<div class="grid-2">
        <div class="card"><div class="setting-group-title" style="margin-top:0">LOADOUT SLOTS</div>
          ${[0, 1].map((i) => `<div class="setting-row"><span class="setting-label">LOADOUT ${i + 1}: ${WEAPONS[d.loadouts[i].primary].name} / ${WEAPONS[d.loadouts[i].secondary].name}</span>
            <button class="btn small ${d.activeLoadout === i ? 'primary' : ''}" data-lo="${i}">${d.activeLoadout === i ? 'ACTIVE' : 'ACTIVATE'}</button></div>`).join('')}
        </div>
        <div class="card"><div class="setting-group-title" style="margin-top:0">SPAWN GEAR (PURCHASE TO STOCK)</div>
          ${GEAR.map((g) => `<div class="setting-row"><span class="setting-label">${g.name} ×${lo.gear[g.id] || 0} <span class="setting-hint">${g.desc}</span></span>
            <button class="btn small" data-buy="gear:${g.id}" ${d.credits < g.price ? 'disabled' : ''}>+1 · ${g.price} CR</button></div>`).join('')}
          <div class="setting-row"><span class="setting-label">RESET ALL PROGRESS</span><button class="btn small danger" data-act="reset-profile">RESET</button></div>
        </div></div>`;
    }
    this.root.innerHTML = `<div class="overlay"></div><div class="panel-full"><div class="sheet">
      ${this.header('ARMORY & PROGRESSION', `CREDITS ${fmtNum(d.credits)} · LEVEL ${p.level} · ${p.rank}`)}
      <div class="tabs">${tabs.map(([k, v]) => `<div class="tab ${this.shopTab === k ? 'active' : ''}" data-tab="${k}">${v}</div>`).join('')}</div>
      <div class="sheet-body">${body}</div></div></div>`;
    this.bindShop();
  }
  bindShop() {
    this.root.querySelector('[data-act="back"]').onclick = () => { this.ctx.audio.click(); this.open('main'); };
    this.root.querySelectorAll('[data-tab]').forEach((el) => el.onclick = () => { this.shopTab = el.dataset.tab; this.ctx.audio.click(); this.renderShop(); });
    this.root.querySelectorAll('[data-class]').forEach((el) => el.onclick = () => { this.shopClass = el.dataset.class; this.ctx.audio.click(); this.renderShop(); });
    this.root.querySelectorAll('[data-cust]').forEach((el) => el.onclick = () => {
      const id = el.dataset.cust;
      this.ctx.profile.equipWeapon('primary', id);
      this.ctx.onRefreshWeapon?.();
      this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelectorAll('[data-equip]').forEach((el) => el.onclick = () => {
      this.ctx.profile.equipWeapon('primary', el.dataset.equip);
      this.ctx.onRefreshWeapon?.();
      this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelectorAll('[data-equip2]').forEach((el) => el.onclick = () => {
      this.ctx.profile.equipWeapon('secondary', el.dataset.equip2);
      this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelectorAll('[data-att]').forEach((el) => el.onclick = () => {
      const [slot, id] = el.dataset.att.split(':');
      this.ctx.profile.toggleAttachment(this.ctx.profile.loadout.primary, slot, id);
      this.ctx.onRefreshWeapon?.();
      this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelectorAll('[data-perk]').forEach((el) => el.onclick = () => {
      this.ctx.profile.equipPerk(el.dataset.perk); this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelectorAll('[data-lo]').forEach((el) => el.onclick = () => {
      this.ctx.profile.data.activeLoadout = Number(el.dataset.lo);
      this.ctx.profile.save(); this.ctx.onRefreshWeapon?.(); this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelectorAll('[data-buy]').forEach((el) => el.onclick = () => {
      const [kind, id] = el.dataset.buy.split(':');
      const p = this.ctx.profile;
      if (kind === 'gear') {
        const g = GEAR.find((x) => x.id === id);
        if (g && p.data.credits >= g.price) {
          p.data.credits -= g.price;
          p.loadout.gear[id] = Math.min(9, (p.loadout.gear[id] || 0) + 1);
          p.save(); this.toast(`+1 ${g.name}`);
        }
      } else if (p.buy(kind, id)) {
        this.toast(`PURCHASED ${p.findEntry(kind, id)?.name || id}`);
        if (kind === 'weapon') p.equipWeapon(['m9','whisper9','deagle'].includes(id) ? 'secondary' : 'primary', id);
        this.ctx.onRefreshWeapon?.();
      } else this.toast('INSUFFICIENT CREDITS OR LEVEL');
      this.ctx.audio.click(); this.renderShop();
    });
    this.root.querySelector('[data-act="reset-profile"]')?.addEventListener('click', () => {
      if (confirm('Reset all progression, weapons and credits?')) {
        this.ctx.profile.reset(); this.ctx.onRefreshWeapon?.(); this.renderShop();
      }
    });
  }

  renderSettings() {
    const s = this.ctx.settings.data;
    const tabs = [['controls', 'CONTROLS'], ['graphics', 'GRAPHICS'], ['audio', 'AUDIO'], ['gameplay', 'GAMEPLAY']];
    let body = '';
    if (this.settingsTab === 'controls') {
      body = `<div class="setting-group-title" style="margin-top:0">KEYBINDINGS (CLICK TO REBIND)</div>
        <div class="grid-2">${Object.entries(BIND_LABELS).map(([act, label]) => `
          <div class="setting-row"><span class="setting-label">${label}</span>
            <button class="key-btn ${this.captureAction === act ? 'listening' : ''}" data-bind="${act}">${this.captureAction === act ? 'PRESS KEY...' : formatCode(s.binds[act])}</button>
          </div>`).join('')}</div>
        <div class="btn-row" style="margin-top:14px"><button class="btn small" data-act="reset-binds">RESET BINDS</button></div>
        <div class="setting-group-title">AIMING & INPUT</div>
        ${this.slider('sens', 'MOUSE SENSITIVITY', 0.0004, 0.008, 0.0002, (v) => v.toFixed(4))}
        ${this.slider('adsSens', 'ADS SENSITIVITY MULT', 0.2, 1.5, 0.05, (v) => v.toFixed(2) + '×')}
        ${this.toggle('invertY', 'INVERT VERTICAL LOOK')}
        ${this.toggle('adsToggle', 'TOGGLE AIM INSTEAD OF HOLD')}
        ${this.toggle('sprintToggle', 'TOGGLE SPRINT')}
        ${this.toggle('crouchToggle', 'TOGGLE CROUCH')}`;
    } else if (this.settingsTab === 'graphics') {
      body = `<div class="setting-group-title" style="margin-top:0">QUALITY PRESET</div>
        <div class="btn-row">${Object.keys(QUALITY_PRESETS).map((k) =>
          `<button class="btn small ${s.preset === k ? 'primary' : ''}" data-preset="${k}">${k.toUpperCase()}</button>`).join('')}</div>
        <div class="setting-group-title">BODYCAM OPTICS</div>
        ${this.select('shutter', 'SHUTTER EXPOSURES (MOTION BLUR)', [[1,'1× FAST'],[2,'2× BALANCED'],[4,'4× CINEMATIC'],[8,'8× ULTRA']])}
        ${this.slider('supersample', 'SUPERSAMPLE SCALE', 1.0, 1.6, 0.1, (v) => v.toFixed(1) + '×')}
        ${this.slider('resolutionScale', 'RESOLUTION SCALE', 0.5, 1.0, 0.05, (v) => Math.round(v * 100) + '%')}
        ${this.select('msaa', 'ANTI-ALIASING', [[0,'OFF'],[2,'2× MSAA'],[4,'4× MSAA']])}
        ${this.slider('fisheye', 'FISHEYE LENS', 0, 1, 0.05, (v) => Math.round(v * 100) + '%')}
        ${this.slider('chroma', 'CHROMATIC ABERRATION', 0, 1, 0.05, (v) => Math.round(v * 100) + '%')}
        ${this.slider('bloom', 'CLIPPED-HIGHLIGHT BLOOM', 0, 1.5, 0.05, (v) => Math.round(v * 100) + '%')}
        ${this.slider('grain', 'SENSOR GRAIN / ENCODER', 0, 1.5, 0.05, (v) => Math.round(v * 100) + '%')}
        ${this.slider('colorGrade', 'SENSOR COLOR GRADE', 0, 1.5, 0.05, (v) => Math.round(v * 100) + '%')}
        ${this.select('exposureMode', 'EXPOSURE METER', [['auto','AUTO (HUNTING IRIS)'],['manual','MANUAL']])}
        ${this.slider('exposureBias', 'EXPOSURE BIAS', -2, 2, 0.1, (v) => (v > 0 ? '+' : '') + v.toFixed(1) + ' EV')}
        ${s.exposureMode === 'manual' ? this.slider('manualExposure', 'MANUAL EXPOSURE', 0.1, 4, 0.1, (v) => v.toFixed(1)) : ''}
        ${this.toggle('nvg', 'NIGHT VISION MODE')}
        <div class="setting-group-title">WORLD & RIG</div>
        ${this.select('shadows', 'SHADOW QUALITY', [['off','OFF'],['low','LOW'],['high','HIGH']])}
        ${this.toggle('flashlightBounce', 'FLASHLIGHT BOUNCE LIGHT')}
        ${this.toggle('dust', 'VOLUMETRIC DUST MOTES')}
        ${this.toggle('decals', 'BULLET HOLES & BLOOD DECALS')}
        ${this.slider('fov', 'CAMERA WIDTH', 70, 110, 2, (v) => v + '°')}
        ${this.slider('cameraMotion', 'BODYCAM MOTION', 0, 1.5, 0.1, (v) => Math.round(v * 100) + '%')}
        ${this.slider('damageShake', 'IMPACT SHAKE', 0, 1.5, 0.1, (v) => Math.round(v * 100) + '%')}
        ${this.toggle('burnIn', 'REC TIMESTAMP BURN-IN')}
        ${this.toggle('showFps', 'SHOW PERFORMANCE TELEMETRY')}
        ${this.select('fpsCap', 'FRAME RATE CAP', [[0,'UNCAPPED'],[30,'30 FPS'],[60,'60 FPS'],[120,'120 FPS']])}`;
    } else if (this.settingsTab === 'audio') {
      body = `<div class="setting-group-title" style="margin-top:0">MIXER</div>
        ${this.toggle('muted', 'MUTE ALL AUDIO')}
        ${this.slider('master', 'MASTER VOLUME', 0, 1, 0.05, pct)}
        ${this.slider('weapons', 'WEAPONS', 0, 1, 0.05, pct)}
        ${this.slider('world', 'IMPACTS & FOLEY', 0, 1, 0.05, pct)}
        ${this.slider('ambience', 'AMBIENCE', 0, 1, 0.05, pct)}
        ${this.slider('voice', 'RADIO & INFECTED', 0, 1, 0.05, pct)}
        ${this.slider('ui', 'INTERFACE', 0, 1, 0.05, pct)}
        ${this.slider('reverb', 'ROOM REVERB', 0, 1, 0.05, pct)}`;
    } else {
      body = `<div class="setting-group-title" style="margin-top:0">GAMEPLAY</div>
        ${this.select('difficulty', 'DIFFICULTY', [['recruit','RECRUIT'],['regular','REGULAR'],['veteran','VETERAN'],['hardcore','HARDCORE']])}
        ${this.select('hudMode', 'HUD STYLE', [['tactical','TACTICAL'],['minimal','MINIMAL'],['off','NO HUD']])}
        ${this.toggle('crosshair', 'DYNAMIC CROSSHAIR')}
        ${this.toggle('hitmarker', 'HITMARKER')}
        ${this.toggle('minimap', 'MINIMAP')}
        ${this.toggle('subtitles', 'RADIO SUBTITLES')}
        ${this.toggle('autoReload', 'AUTOMATIC RELOAD')}
        <div class="setting-group-title">CONFIGURATION</div>
        <div class="btn-row"><button class="btn small" data-act="export">EXPORT SETTINGS</button>
          <button class="btn small" data-act="import">IMPORT SETTINGS</button>
          <button class="btn small" data-act="reset-settings">RESET DEFAULTS</button></div>`;
    }
    this.root.innerHTML = `<div class="overlay"></div><div class="panel-full"><div class="sheet">
      ${this.header('SETTINGS')}
      <div class="tabs">${tabs.map(([k, v]) => `<div class="tab ${this.settingsTab === k ? 'active' : ''}" data-tab="${k}">${v}</div>`).join('')}</div>
      <div class="sheet-body">${body}</div></div></div>`;
    this.bindSettings();
  }
  slider(k, label, min, max, step, fmt) {
    const v = this.ctx.settings.get(k);
    return `<div class="setting-row"><div><div class="setting-label">${label}</div></div>
      <div class="setting-ctl"><input type="range" data-set="${k}" min="${min}" max="${max}" step="${step}" value="${v}"><span class="setting-label" style="min-width:64px;text-align:right" data-val="${k}">${fmt(v)}</span></div></div>`;
  }
  toggle(k, label, hint = '') {
    const v = this.ctx.settings.get(k);
    return `<div class="setting-row"><div><div class="setting-label">${label}</div>${hint ? `<div class="setting-hint">${hint}</div>` : ''}</div>
      <div class="toggle ${v ? 'on' : ''}" data-toggle="${k}"><i></i></div></div>`;
  }
  select(k, label, opts) {
    const v = this.ctx.settings.get(k);
    return `<div class="setting-row"><span class="setting-label">${label}</span>
      <select data-set="${k}">${opts.map(([val, text]) => `<option value="${val}" ${String(v) === String(val) ? 'selected' : ''}>${text}</option>`).join('')}</select></div>`;
  }
  bindSettings() {
    this.root.querySelector('[data-act="back"]').onclick = () => {
      this.captureAction = null;
      this.ctx.audio.click();
      this.open(this.ctx.game.state === 'paused' ? 'pause' : 'main');
    };
    this.root.querySelectorAll('[data-tab]').forEach((el) => el.onclick = () => { this.settingsTab = el.dataset.tab; this.ctx.audio.click(); this.renderSettings(); });
    this.root.querySelectorAll('[data-set]').forEach((el) => {
      const apply = () => {
        const k = el.dataset.set;
        let v = el.type === 'range' ? parseFloat(el.value) : el.value;
        if (k === 'shutter' || k === 'msaa') v = Number(v);
        this.ctx.settings.set(k, v);
        const out = this.root.querySelector(`[data-val="${k}"]`);
        if (out) {
          const formats = {
            sens: (x) => x.toFixed(4), adsSens: (x) => x.toFixed(2) + '×',
            resolutionScale: (x) => Math.round(x * 100) + '%', supersample: (x) => x.toFixed(1) + '×',
            exposureBias: (x) => (x > 0 ? '+' : '') + x.toFixed(1) + ' EV',
            fov: (x) => x + '°', manualExposure: (x) => x.toFixed(1),
          };
          out.textContent = (formats[k] || pct)(v);
        }
        if (['preset', 'shutter', 'supersample', 'resolutionScale', 'msaa'].includes(k)) this.ctx.onGraphicsChange?.();
      };
      el.oninput = apply;
      el.onchange = apply;
    });
    this.root.querySelectorAll('[data-toggle]').forEach((el) => el.onclick = () => {
      const k = el.dataset.toggle;
      this.ctx.settings.set(k, !this.ctx.settings.get(k));
      el.classList.toggle('on');
      this.ctx.audio.click();
      if (k === 'nvg') this.ctx.onGraphicsChange?.();
    });
    this.root.querySelectorAll('[data-preset]').forEach((el) => el.onclick = () => {
      this.ctx.settings.applyPreset(el.dataset.preset);
      this.ctx.onGraphicsChange?.();
      this.ctx.audio.click();
      this.renderSettings();
    });
    this.root.querySelectorAll('[data-bind]').forEach((el) => el.onclick = () => {
      this.captureAction = el.dataset.bind;
      this.renderSettings();
      this.ctx.input.captureNext((code) => {
        this.ctx.settings.setBind(this.captureAction, code);
        this.ctx.input.refreshBinds();
        this.captureAction = null;
        this.ctx.audio.click();
        this.renderSettings();
      });
    });
    this.root.querySelector('[data-act="reset-binds"]').onclick = () => {
      this.ctx.settings.resetBinds(); this.ctx.input.refreshBinds(); this.renderSettings();
    };
    const resetBtn = this.root.querySelector('[data-act="reset-settings"]');
    if (resetBtn) resetBtn.onclick = () => {
      this.ctx.settings.data = structuredClone(DEFAULT_SETTINGS);
      this.ctx.settings.save(); this.ctx.onGraphicsChange?.(); this.ctx.audio.applySettings(); this.renderSettings();
    };
    const exportBtn = this.root.querySelector('[data-act="export"]');
    if (exportBtn) exportBtn.onclick = () => {
      const txt = this.ctx.settings.export();
      navigator.clipboard?.writeText(txt).then(() => this.toast('SETTINGS COPIED'), () => this.toast(txt.slice(0, 60)));
    };
    const importBtn = this.root.querySelector('[data-act="import"]');
    if (importBtn) importBtn.onclick = () => {
      const txt = prompt('Paste exported settings JSON:');
      if (txt && this.ctx.settings.import(txt)) { this.ctx.onGraphicsChange?.(); this.renderSettings(); this.toast('SETTINGS IMPORTED'); }
    };
  }
  renderPause() {
    this.root.innerHTML = `<div class="overlay"></div><div class="panel-full"><div class="sheet" style="max-width:520px">
      ${this.header('OPERATION PAUSED', 'BWC-7 // STANDBY')}
      <div class="sheet-body">
        <div class="btn-row" style="flex-direction:column">
          <button class="btn primary" data-act="resume" style="font-size:18px;padding:14px">▶ RESUME OPERATION</button>
          <button class="btn" data-act="settings">SETTINGS</button>
          <button class="btn" data-act="shop">ARMORY</button>
          <button class="btn danger" data-act="quit">ABORT TO MAIN MENU</button>
        </div>
        <div class="foot-note">ESC TO RESUME · CLICK RESUME TO RE-LOCK POINTER</div>
      </div></div></div>`;
    this.root.querySelector('[data-act="resume"]').onclick = () => { this.ctx.audio.click(); this.close(); this.ctx.onResume(); };
    this.root.querySelector('[data-act="settings"]').onclick = () => { this.ctx.audio.click(); this.open('settings'); };
    this.root.querySelector('[data-act="shop"]').onclick = () => { this.ctx.audio.click(); this.shopTab = 'weapons'; this.open('shop'); };
    this.root.querySelector('[data-act="quit"]').onclick = () => { this.ctx.audio.click(); this.close(); this.ctx.onQuit(); };
    this.root.querySelector('[data-act="back"]').onclick = () => { this.ctx.audio.click(); this.close(); this.ctx.onResume(); };
  }
  showScoreboard(visible) {
    if (!this.sbEl) {
      this.sbEl = document.createElement('div');
      this.sbEl.className = 'hidden';
      this.sbEl.style.cssText = 'position:absolute;inset:0;z-index:25;pointer-events:none;';
      document.getElementById('app').appendChild(this.sbEl);
    }
    if (!visible) { this.sbEl.classList.add('hidden'); return; }
    const g = this.ctx.game;
    const list = g.world.actors.filter((a) => a.team !== 'zombie');
    this.sbEl.classList.remove('hidden');
    this.sbEl.innerHTML = `<div class="overlay" style="background:rgba(6,8,9,.55)"></div>
      <div class="panel-full"><div class="sheet" style="max-width:760px">
        <div class="sheet-head"><div><div class="eyebrow">SECTOR 07 // LIVE FEED</div><h2>TACTICAL ROSTER</h2></div></div>
        <div class="sheet-body">
          <table class="score-table"><thead><tr><th>OPERATOR</th><th>SIDE</th><th>STATUS</th><th>HEALTH</th><th>KILLS</th></tr></thead><tbody>
          ${list.map((a) => `<tr class="${a === g.player ? 'you' : ''} ${a.team}"><td>${a === g.player ? 'YOU (UNIT-07)' : a.name}</td>
            <td>${a.team.toUpperCase()}</td><td>${a.dead ? 'KIA' : 'ACTIVE'}</td><td>${Math.ceil(a.hp)}</td><td>${a === g.player ? (g.modeController?.kills || 0) : (a.kills || 0)}</td></tr>`).join('')}
          </tbody></table>
          <div class="foot-note">HOLD TAB TO VIEW · MISSION ${g.modeController?.getObjective() || ''}</div>
        </div></div></div>`;
  }
  renderEnd() {
    const r = this.ctx.game.lastResult || {};
    this.root.innerHTML = `<div class="overlay"></div><div class="panel-full"><div class="sheet" style="max-width:640px">
      ${this.header('AFTER-ACTION REPORT', 'AXON SYSTEMS // DEBRIEF')}
      <div class="sheet-body">
        <div class="eyebrow">${r.reason || 'OPERATION COMPLETE'}</div>
        <div class="result-big ${r.win ? 'win' : 'lose'}">${r.win ? 'SUCCESS' : 'FAILED'}</div>
        <div class="result-stats">
          <div>KILLS<b>${this.ctx.game.modeController.kills}</b></div>
          <div>HEADSHOTS<b>${this.ctx.game.modeController.headshots}</b></div>
          <div>SCORE<b>${this.ctx.game.modeController.score}</b></div>
          <div>CREDITS<b>+${fmtNum(r.credits || 0)}</b></div>
          <div>XP<b>+${fmtNum(r.xp || 0)}</b></div>
        </div>
        <div class="btn-row"><button class="btn primary" data-act="again">▶ REDEPLOY</button>
          <button class="btn" data-act="shop">ARMORY</button><button class="btn" data-act="main">MAIN MENU</button></div>
      </div></div></div>`;
    this.root.querySelector('[data-act="again"]').onclick = () => { this.ctx.audio.click(); this.close(); this.ctx.onDeploy(this.ctx.game.modeController.mode); };
    this.root.querySelector('[data-act="shop"]').onclick = () => { this.ctx.audio.click(); this.shopTab = 'weapons'; this.open('shop'); };
    this.root.querySelector('[data-act="main"]').onclick = () => { this.ctx.audio.click(); this.close(); this.ctx.onQuit(); };
    this.root.querySelector('[data-act="back"]').onclick = () => { this.ctx.audio.click(); this.close(); this.ctx.onQuit(); };
  }
}
function pct(v) { return Math.round(v * 100) + '%'; }
