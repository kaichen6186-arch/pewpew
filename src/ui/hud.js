import { clamp, fmtTime } from '../core/utils.js';

export class HUD {
  constructor(root, settings) {
    this.root = root;
    this.settings = settings;
    this.killfeed = [];
    this.bannerT = 0;
    this.hitT = 0;
    this.dmgDirs = [];
    this.battery = 96;
    this.render();
  }
  render() {
    this.root.innerHTML = `
      <div class="hud-corner hud-tl" id="hud-burnin">
        <div><span class="rec-dot"></span>REC <span id="hud-clock"></span></div>
        <div class="burnin">AXON BWC-7 // UNIT-07 // SECTOR 07</div>
        <div class="burnin-dim" id="hud-signal">BAT 96% · 1080P 30FPS · 4G LTE</div>
      </div>
      <div class="hud-corner hud-tc" id="hud-center">
        <div class="hud-objective" id="hud-obj"></div>
        <div class="hud-subobj" id="hud-subobj"></div>
        <div class="hud-score hidden" id="hud-score"><span class="ally" id="hud-ally">0</span><span id="hud-timer">00:00</span><span class="enemy" id="hud-enemy">0</span></div>
        <div class="compass"><div class="compass-track" id="hud-compass"></div><div class="compass-needle"></div></div>
      </div>
      <div class="hud-corner hud-tr">
        <div class="killfeed" id="hud-killfeed"></div>
      </div>
      <div class="hud-corner hud-bl">
        <div class="burnin" style="font-size:10px;letter-spacing:2px" id="hud-hp-text">VITALS 100</div>
        <div class="bar-wrap"><div class="bar-label"><span>HEALTH</span><span id="hud-hp-num">100</span></div><div class="bar bar-hp"><i id="hud-hp"></i></div></div>
        <div class="bar-wrap" id="hud-armor-wrap"><div class="bar-label"><span>ARMOR</span><span id="hud-armor-num">50</span></div><div class="bar bar-armor"><i id="hud-armor"></i></div></div>
        <div class="hud-gear" id="hud-gear"></div>
        <div class="squad" id="hud-squad"></div>
      </div>
      <div class="hud-corner hud-br">
        <div class="ammo-big"><span id="hud-mag">30</span><span class="ammo-res" id="hud-res">/150</span></div>
        <div class="ammo-meta"><span id="hud-wname">M4 TACTICAL CARBINE</span></div>
        <div class="ammo-meta"><span class="firemode" id="hud-mode">AUTO</span> · <span id="hud-cal">5.56×45MM</span></div>
        <div class="ammo-meta" id="hud-att"></div>
      </div>
      <div class="crosshair" id="hud-cross"><i class="ch-line ch-t"></i><i class="ch-line ch-b"></i><i class="ch-line ch-l"></i><i class="ch-line ch-r"></i></div>
      <div class="hitmarker" id="hud-hit"><i></i><i></i><i></i><i></i></div>
      <div class="damage-arc" id="hud-dmg"></div>
      <div class="banner" id="hud-banner"><div class="banner-title" id="hud-banner-t"></div><div class="banner-sub" id="hud-banner-s"></div></div>
      <div class="prompt hidden" id="hud-prompt"></div>
      <div class="fps-tag hidden" id="hud-fps"></div>
    `;
    this.el = Object.fromEntries([...this.root.querySelectorAll('[id]')].map((e) => [e.id.replace('hud-', ''), e]));
    this.buildCompass();
  }
  buildCompass() {
    const marks = [];
    for (let d = 0; d < 360; d += 15) {
      const label = d % 90 === 0 ? ['N', 'E', 'S', 'W'][d / 90] : d % 45 === 0 ? String(d) : '·';
      marks.push(`<span style="display:inline-block;width:26px;text-align:center">${label}</span>`);
    }
    this.el.compass.innerHTML = marks.join('');
  }
  addKill(killer, victim, headshot, killerTeam) {
    const item = document.createElement('div');
    item.className = 'kf-item' + (headshot ? ' head' : '');
    item.innerHTML = `<span style="color:${killerTeam === 'ally' ? '#7ec0d4' : '#d94b3a'}">${killer}</span> ${headshot ? '<span class="hs">⌖</span> ' : '› '}${victim}`;
    this.el.killfeed.prepend(item);
    while (this.el.killfeed.children.length > 5) this.el.killfeed.lastElementChild?.remove();
    setTimeout(() => item.remove(), 5200);
  }
  banner(title, sub = '', dur = 2.4) {
    this.el['banner-t'].textContent = title;
    this.el['banner-s'].textContent = sub;
    this.el.banner.classList.add('show');
    this.bannerT = dur;
  }
  hitmarker(headshot = false) {
    this.el.hit.classList.toggle('head', headshot);
    this.el.hit.classList.add('show');
    this.hitT = 0.16;
  }
  damageDirection(angle) {
    const d = document.createElement('div');
    d.className = 'dmg-ind show';
    d.style.transform = `rotate(${angle}rad)`;
    this.el.dmg.appendChild(d);
    setTimeout(() => d.remove(), 650);
  }
  setPrompt(text) {
    if (text) { this.el.prompt.textContent = text; this.el.prompt.classList.remove('hidden'); }
    else this.el.prompt.classList.add('hidden');
  }
  update(dt, state) {
    const s = this.settings;
    const mode = s.get('hudMode');
    const burn = s.get('burnIn');
    this.el['burnin'].style.display = burn ? '' : 'none';
    this.root.style.opacity = mode === 'off' ? '0' : '1';
    const minimal = mode === 'minimal';
    this.el.squad.style.display = minimal ? 'none' : '';
    this.el['armor-wrap'].style.display = minimal ? 'none' : '';

    // Burn-in clock & battery
    if (burn) {
      const t = new Date(Date.now());
      this.el.clock.textContent = `${t.toISOString().slice(0, 10)} ${t.toTimeString().slice(0, 8)} UTC`;
      this.battery = Math.max(3, this.battery - dt * 0.004);
      this.el.signal.textContent = `BAT ${Math.round(this.battery)}% · 1440P 30FPS · BWC-7`;
    }
    // Objective & score
    this.el.obj.textContent = state.objective || '';
    this.el.subobj.textContent = state.subobjective || '';
    if (state.mode === 'tdm') {
      this.el.score.classList.remove('hidden');
      this.el.ally.textContent = state.allyScore;
      this.el.enemy.textContent = state.enemyScore;
      this.el.timer.textContent = fmtTime(state.time);
    } else this.el.score.classList.add('hidden');
    // Compass scroll
    const deg = ((-state.yaw * 180 / Math.PI) % 360 + 360) % 360;
    this.el.compass.style.transform = `translateX(${160 - deg * (this.el.compass.scrollWidth / 360)}px)`;

    // Vitals
    const p = state.player;
    const hp = Math.max(0, Math.ceil(p.hp));
    this.el.hp.style.width = `${clamp(hp / p.maxHp * 100, 0, 100)}%`;
    this.el['hp-num'].textContent = hp;
    this.el['hp-text'].textContent = `VITALS ${hp}  |  ARMOR ${Math.ceil(p.armor)}`;
    this.el.armor.style.width = `${clamp(p.armor / 50 * 100, 0, 100)}%`;
    this.el['armor-num'].textContent = Math.ceil(p.armor);
    this.el.gear.innerHTML = `MEDKIT <b>${p.medkits}</b> [H] &nbsp; FRAG <b>${p.frags}</b> [G] &nbsp; LIGHT <b>${p.flashlightOn ? 'ON' : 'OFF'}</b> [T]`;
    if (state.squad?.length && !minimal) {
      this.el.squad.innerHTML = state.squad.map((a) =>
        `<div class="squad-row ${a.dead ? 'down' : ''}"><span class="s-dot">${a.dead ? '✕' : '●'}</span>${a.name} <span style="opacity:.6">${a.dead ? 'KIA' : Math.ceil(a.hp) + 'HP'}</span></div>`).join('');
    } else this.el.squad.innerHTML = '';
    // Ammo
    const ammo = p.currentAmmo;
    const w = p.weaponDef;
    this.el.mag.textContent = ammo.mag;
    this.el.res.textContent = `/${ammo.reserve}`;
    this.el.mag.classList.toggle('ammo-low', ammo.mag <= Math.max(2, p.stats.mag * 0.2));
    this.el['wname'].textContent = w.name;
    this.el['cal'].textContent = w.caliber;
    this.el.mode.textContent = p.reloadT > 0 ? 'RELOADING' : p.fireMode.toUpperCase();
    const atts = Object.values(p.attachments).filter(Boolean).length;
    this.el.att.textContent = atts ? `${atts} ATTACHMENT${atts > 1 ? 'S' : ''}` : w.class.toUpperCase();
    // Crosshair
    this.el.cross.style.display = s.get('crosshair') && !p.aiming ? '' : 'none';
    const gap = clamp(6 + p.recoilSpread * 420 + (p.horizontalSpeed > 0.5 ? 4 : 0), 5, 34);
    this.el.cross.querySelector('.ch-t').style.bottom = `${gap}px`;
    this.el.cross.querySelector('.ch-b').style.top = `${gap}px`;
    this.el.cross.querySelector('.ch-l').style.right = `${gap}px`;
    this.el.cross.querySelector('.ch-r').style.left = `${gap}px`;
    // Timers
    if (this.hitT > 0) { this.hitT -= dt; if (this.hitT <= 0) this.el.hit.classList.remove('show'); }
    if (this.bannerT > 0) { this.bannerT -= dt; if (this.bannerT <= 0) this.el.banner.classList.remove('show'); }
    this.el.fps.classList.toggle('hidden', !s.get('showFps'));
    if (s.get('showFps')) this.el.fps.textContent = `${Math.round(state.fps || 0)} FPS · ${s.get('shutter')}× SHUTTER`;
  }
}
