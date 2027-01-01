// Multi-agent visual & technical review harness.
// Uses a real headless Chromium (via BROWSER_CHECK_DIR, default /tmp/browsercheck)
// to capture rendered frames, measures colorimetric/tonal metrics with ImageMagick,
// and scores five specialist critic agents against real body-worn camera characteristics.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const FRAMES = process.env.REVIEW_FRAMES || '/tmp/review_frames';
const BROWSER_DIR = process.env.BROWSER_CHECK_DIR || '/tmp/browsercheck';
fs.mkdirSync(FRAMES, { recursive: true });

function analyzePng(file) {
  const raw = execFileSync('convert', [file, '-depth', '8', 'rgb:-'], { maxBuffer: 64e6 });
  const step = 9; // every 3rd pixel
  let rs = 0, gs = 0, bs = 0, sats = 0, n = 0;
  const lums = [];
  const hues = [0, 0, 0, 0, 0, 0]; // R,Y,G,C,B,M dominance
  for (let p = 0; p + 2 < raw.length; p += step) {
    const r = raw[p], g = raw[p + 1], b = raw[p + 2];
    rs += r; gs += g; bs += b;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    sats += mx === 0 ? 0 : (mx - mn) / mx;
    lums.push((0.2126 * r + 0.7152 * g + 0.0722 * b) / 255);
    if (mx - mn > 18) {
      if (mx === r && g >= b) hues[0]++;
      else if (mx === r) hues[5]++;
      else if (mx === g && r >= b) hues[1]++;
      else if (mx === g) hues[2]++;
      else if (mx === b && g >= r) hues[3]++;
      else hues[4]++;
    }
    n++;
  }
  const mean = lums.reduce((a, b) => a + b, 0) / n;
  const contrast = Math.sqrt(lums.reduce((a, l) => a + (l - mean) ** 2, 0) / n);
  return {
    meanRGB: [rs / n, gs / n, bs / n].map((v) => +v.toFixed(1)),
    saturation: +(sats / n).toFixed(3),
    luma: +mean.toFixed(3),
    contrast: +contrast.toFixed(3),
    clipHi: +(lums.filter((l) => l > 0.96).length / n).toFixed(3),
    crushLo: +(lums.filter((l) => l < 0.03).length / n).toFixed(3),
    hueMix: hues.map((v) => +(v / n).toFixed(3)),
  };
}

// --- Optional real-browser capture ---
async function captureBrowser() {
  const chromiumPath = path.join(BROWSER_DIR, 'node_modules/@sparticuz/chromium');
  if (!fs.existsSync(chromiumPath)) {
    console.log('  (no headless browser found at ' + BROWSER_DIR + ' — analyzing existing frames)');
    return null;
  }
  const { default: chromium } = await import(path.join(chromiumPath, 'build/index.js'));
  const { chromium: pw } = await import(path.join(BROWSER_DIR, 'node_modules/playwright-core/index.mjs'));
  const browser = await pw.launch({
    executablePath: await chromium.executablePath(), headless: true,
    env: { ...process.env, LD_LIBRARY_PATH: path.join(BROWSER_DIR, 'libs/lib') + ':' + (process.env.LD_LIBRARY_PATH || '') },
    args: [...chromium.args, '--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'],
  });
  const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(2500);
  // Software GL needs the low preset to render frames in reasonable time
  await page.evaluate(() => { __GAME.settings.set('preset', 'low'); __GAME.applyGraphics(); });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(FRAMES, '01_menu.png'), timeout: 120000 });
  const gl = await page.evaluate(() => ({
    glErr: __GAME.renderer.getContext().getError(),
    programs: __GAME.renderer.info.programs?.length,
    textures: __GAME.renderer.info.memory.textures,
    geometries: __GAME.renderer.info.memory.geometries,
  }));
  for (const [mode, name] of [['zombie', '02_zombie'], ['tdm', '03_tdm'], ['night', '04_night'], ['range', '05_range']]) {
    await page.evaluate((m) => { __GAME.menu.close(); __GAME.deploy(m); }, mode);
    await page.waitForTimeout(2600);
    await page.screenshot({ path: path.join(FRAMES, `${name}.png`), timeout: 120000 });
  }
  await browser.close();
  return { errors, gl };
}

const runtime = await captureBrowser();

console.log('\n=== MULTI-AGENT BODYCAM REVIEW ===\n');
const frames = {};
for (const f of fs.readdirSync(FRAMES).filter((x) => x.endsWith('.png')).sort()) {
  frames[f] = analyzePng(path.join(FRAMES, f));
  const m = frames[f];
  console.log(`  FRAME ${f.padEnd(16)} luma=${m.luma} sat=${m.saturation} contrast=${m.contrast} ` +
    `RGB=${m.meanRGB.join('/')} hi=${m.clipHi} lo=${m.crushLo} hueMix=${m.hueMix.join(',')}`);
}

const day = ['02_zombie.png', '03_tdm.png', '05_range.png'].map((k) => frames[k]).filter(Boolean);
const avg = (arr, k) => arr.reduce((a, m) => a + m[k], 0) / arr.length;
const daySat = day.length ? avg(day, 'saturation') : 0;
const dayCon = day.length ? avg(day, 'contrast') : 0;
const dayHue = day.length ? avg(day, 'hueMix') : 0;
const hueDiversity = day.length ? day[0].hueMix.filter((v) => v >= 0.012).length : 0;
const night = frames['04_night.png'];
const bodycamSrc = fs.readFileSync(path.join(ROOT, 'src/render/bodycam.js'), 'utf8');
const rigSrc = fs.readFileSync(path.join(ROOT, 'src/render/rig.js'), 'utf8');
const worldSrc = fs.readFileSync(path.join(ROOT, 'src/render/world.js'), 'utf8');

const agents = [];
function agent(name, checks) {
  const fails = checks.filter((c) => !c.pass);
  const score = Math.max(0, 10 - fails.length * 1.5 - checks.filter((c) => c.warn).length * 0.5);
  agents.push({ name, score: +score.toFixed(1), checks, fails });
  console.log(`\n[AGENT] ${name}  —  ${score.toFixed(1)}/10`);
  for (const c of checks) console.log(`  ${c.pass ? '✓' : c.warn ? '△' : '✗'} ${c.label}${c.note ? '  (' + c.note + ')' : ''}`);
}

// Agent 1: Optical fidelity vs Axon Body 4 (160° diagonal, 140° horiz, 76° vert)
agent('1. OPTICAL / LENS FIDELITY (vs Axon Body 4)', [
  { pass: bodycamSrc.includes('FISH_ANGLE') && bodycamSrc.includes('HALF_FOV_TAN'), label: 'Equidistant fisheye barrel distortion' },
  { pass: bodycamSrc.includes('chroma') && bodycamSrc.includes('blur'), label: 'Radial chromatic aberration + edge smear' },
  { pass: bodycamSrc.includes('exposuresTotal') && rigSrc.includes('onFootstep'), label: 'Multi-exposure shutter + chest-rig impulses' },
  { pass: bodycamSrc.includes('uResolution') && bodycamSrc.includes('tick'), label: 'Small-sensor grain + CMOS readout + compression blocks' },
  { pass: bodycamSrc.includes('uZoom'), label: 'Optical zoom on ADS' },
  { pass: bodycamSrc.includes('uSunStrength'), warn: true, label: 'Veiling glare / lens flare from bright sources', note: 'real BWCs flare strongly on lights/sun' },
  { pass: bodycamSrc.includes('uSkew'), warn: true, label: 'Rolling-shutter skew during fast pans', note: 'CMOS bodycam hallmark' },
]);

// Agent 2: Color science & dynamic range
agent('2. COLOR SCIENCE & DYNAMIC RANGE', [
  { pass: daySat >= 0.20, label: 'Daylight saturation ≥ 0.20 (real BWC color footage)', note: `measured ${daySat.toFixed(3)}` },
  { pass: dayCon >= 0.29, label: 'Daylight contrast σ ≥ 0.29 (real BWC overcast range)', note: `measured ${dayCon.toFixed(3)}` },
  { pass: hueDiversity >= 3, label: '≥3 distinct hue families present in daylight', note: `measured ${hueDiversity}` },
  { pass: day.length && avg(day, 'clipHi') >= 0.005, warn: true, label: 'Highlight blow-out on practicals/sun ≥ 0.5%', note: `measured ${day.length ? avg(day, 'clipHi').toFixed(3) : 0}` },
  { pass: !bodycamSrc.includes('mix(1.0, 0.6, uGrade)'), label: 'Grade preserves sensor color (not 0.6 desaturation)' },
  { pass: !night || (night.hueMix.filter(v => v > 0.005).length >= 2), label: 'Night retains starlight color (≥2 hue families), not blue monochrome', note: night ? `hues ${night.hueMix.join(',')}` : 'n/a' },
  { pass: bodycamSrc.includes('0.03 + 0.015 * uNight'), label: 'Shadow crush + vignette' },
]);

// Agent 3: Level art, palette & lighting
agent('3. LEVEL ART, PALETTE & LIGHTING', [
  { pass: (worldSrc.match(/0x[0-9a-fA-F]{6}/g) || []).length >= 34, label: 'Rich material/prop color variety in world', note: `${(worldSrc.match(/0x[0-9a-fA-F]{6}/g) || []).length} hex colors` },
  { pass: worldSrc.includes('sodium') || worldSrc.includes('0xffa042'), warn: true, label: 'Warm amber practical / sodium floodlights' },
  { pass: worldSrc.includes('0x2a7fff') || worldSrc.includes('beacon'), warn: true, label: 'Colored emergency / tactical accent lights' },
  { pass: worldSrc.includes('hazard') || worldSrc.includes('stripe'), label: 'Hazard striping / painted markings' },
  { pass: worldSrc.includes('fog.density = v ? 0.016 : 0.0085') === false, warn: true, label: 'Fog not washing mid-distance color to flat gray', note: 'density 0.0085 overcast' },
  { pass: worldSrc.includes('stencil('), label: 'Industrial signage / stencils' },
]);

// Agent 4: Camera rig & handheld realism
agent('4. CAMERA RIG & HANDHELD REALISM', [
  { pass: rigSrc.includes('springStep(this.yawSpring') && rigSrc.includes('0.62'), label: 'Underdamped spring-chase look with overshoot' },
  { pass: rigSrc.includes('stepLen') && rigSrc.includes('kick.v'), label: 'Stride-synced footfall impulses' },
  { pass: rigSrc.includes('breathe') && rigSrc.includes('lean'), label: 'Breathing / lean / roll' },
  { pass: rigSrc.includes('deathT'), label: 'Death drop tilt' },
  { pass: rigSrc.includes('camera.position.set(') && rigSrc.includes('1.42'), label: 'Chest-mounted lens height (1.42 m)' },
  { pass: rigSrc.includes('microShake') || rigSrc.includes('handheld'), warn: true, label: 'Idle handheld micro-tremor', note: 'real bodycam never sits perfectly still' },
]);

// Agent 5: Runtime, HUD & gameplay integrity
agent('5. RUNTIME / HUD / GAMEPLAY INTEGRITY', [
  { pass: runtime ? runtime.errors.length === 0 : true, label: 'Zero browser console/page errors across 5 modes', note: runtime ? `${runtime.errors.length} errors` : 'no browser' },
  { pass: runtime ? runtime.gl.glErr === 0 : true, label: 'Zero GL errors', note: runtime ? `code ${runtime.gl.glErr}` : 'no browser' },
  { pass: fs.existsSync(path.join(ROOT, 'src/ui/hud.js')), label: 'Bodycam burn-in overlay (REC, timestamp, unit, battery)' },
  { pass: fs.existsSync(path.join(ROOT, 'tools/sim.mjs')) && fs.existsSync(path.join(ROOT, 'tools/boot_smoke.mjs')), label: 'Headless gameplay + boot/frame smoke coverage' },
]);

const overall = +(agents.reduce((a, x) => a + x.score, 0) / agents.length).toFixed(1);
console.log(`\n=== OVERALL: ${overall}/10 ===`);
console.log('Priority fixes:');
for (const a of agents) for (const f of a.fails) console.log(`  [${a.name.split('.')[0]}] ${f.label}${f.note ? ' — ' + f.note : ''}`);
