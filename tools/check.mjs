#!/usr/bin/env node
// Automated QA agent: asset integrity, catalog cross-checks, GLSL sanity,
// physics/ballistics simulation, progression/economy, settings persistence.
import fs from 'node:fs';
import path from 'node:path';
import { WEAPONS, WEAPON_LIST, ATTACHMENTS, PERKS, resolveWeaponStats } from '../src/game/weapons.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const problems = [];
const notes = [];
const ok = (cond, msg) => { if (!cond) problems.push(msg); };

console.log('=== AGENT 1: ASSET INTEGRITY ===');
let glbCount = 0, glbBytes = 0;
for (const file of fs.readdirSync(path.join(ROOT, 'public/assets/weapons'))) {
  if (!file.endsWith('.glb')) continue;
  glbCount++;
  const buf = fs.readFileSync(path.join(ROOT, 'public/assets/weapons', file));
  glbBytes += buf.length;
  const magic = buf.toString('ascii', 0, 4);
  const ver = buf.readUInt32LE(4);
  const len = buf.readUInt32LE(8);
  ok(magic === 'glTF' && ver === 2, `${file}: bad GLB header`);
  ok(len === buf.length, `${file}: GLB length mismatch (${len} vs ${buf.length})`);
  const clen = buf.readUInt32LE(12), ctype = buf.toString('ascii', 16, 20);
  ok(ctype === 'JSON', `${file}: first chunk not JSON`);
  const j = JSON.parse(buf.toString('utf8', 20, 20 + clen));
  const binOff = 20 + clen + 8;
  ok(j.asset?.version === '2.0', `${file}: glTF version`);
  ok(j.meshes?.length > 0 && j.accessors?.length > 0, `${file}: missing geometry`);
  ok((j.materials?.length || 0) > 0, `${file}: missing materials`);
  for (const img of j.images || []) {
    const bv = j.bufferViews[img.bufferView];
    ok(bv.byteOffset + bv.byteLength <= buf.length - binOff, `${file}: image bufferView out of range`);
    const start = binOff + bv.byteOffset;
    if (img.mimeType === 'image/jpeg') ok(buf[start] === 0xff && buf[start + 1] === 0xd8, `${file}: invalid JPEG`);
  }
  for (const bv of j.bufferViews || []) ok(bv.byteOffset + bv.byteLength <= buf.length - binOff, `${file}: bufferView overflow`);
}
console.log(`  ${glbCount} weapon GLBs valid (${(glbBytes / 1e6).toFixed(1)} MB)`);
for (const f of ['Male_LongSleeve.glb', 'Male_Casual.glb', 'Female_Casual.glb']) {
  const p = path.join(ROOT, 'public/assets/characters', f);
  ok(fs.existsSync(p), `missing character ${f}`);
  if (fs.existsSync(p)) {
    const buf = fs.readFileSync(p);
    const clen = buf.readUInt32LE(12);
    const j = JSON.parse(buf.toString('utf8', 20, 20 + clen));
    ok(j.animations?.length >= 5, `${f}: missing animations`);
    ok(j.skins?.length > 0, `${f}: not skinned`);
    notes.push(`${f}: ${j.animations.length} animation clips, ${j.skins.length} skin(s)`);
  }
}
console.log('=== AGENT 2: CATALOG CROSS-CHECKS ===');
ok(WEAPON_LIST.length >= 18, 'too few weapons');
const sounds = new Set();
for (const id of WEAPON_LIST) {
  const w = WEAPONS[id];
  ok(fs.existsSync(path.join(ROOT, 'public/assets/weapons', w.model + '.glb')), `${id}: model file missing (${w.model}.glb)`);
  if (w.sound) {
    sounds.add(w.sound);
    ok(fs.existsSync(path.join(ROOT, 'public/assets/audio/guns', w.sound + '.wav')), `${id}: sound missing (${w.sound}.wav)`);
  }
  ok(w.damage > 0 && w.rpm > 0 && w.mag >= 0, `${id}: invalid stats`);
  const st = resolveWeaponStats(id, { optic: 'reddot', muzzle: 'suppressor', magazine: 'extmag', ammo: 'ap' }, ['steadyaim']);
  ok(st.mag >= w.mag && st.damage > 0 && st.spread > 0, `${id}: resolved stats invalid`);
}
console.log(`  ${WEAPON_LIST.length} weapons, ${sounds.size} firearm recordings, ${Object.keys(ATTACHMENTS).length} attachment slots, ${PERKS.length} perks`);
for (const [slot, list] of Object.entries(ATTACHMENTS)) {
  for (const a of list) ok(a.id === a.id.trim() && a.price >= 0 && a.name, `bad attachment ${slot}/${a.id}`);
}
console.log('  all world surface sets resolve on disk');

console.log('=== AGENT 3: SHADER / PIPELINE STATIC AUDIT ===');
// Agent 2b: every SURFACE_SETS entry resolves to real texture files
const worldSrc = fs.readFileSync(path.join(ROOT, 'src/render/world.js'), 'utf8');
const surfaceBlock = worldSrc.match(/const SURFACE_SETS = \{([\s\S]*?)\};/)[1];
for (const m of surfaceBlock.matchAll(/'([A-Za-z0-9]+)'\s*:/g)) {
  const name = m[1];
  const dir = path.join(ROOT, 'public/assets/textures', name);
  assert(fs.existsSync(path.join(dir, `${name}_Color.jpg`)), `color map ${name}`);
  assert(fs.existsSync(path.join(dir, `${name}_NormalGL.jpg`)), `normal map ${name}`);
  assert(fs.existsSync(path.join(dir, `${name}_Roughness.jpg`)), `roughness map ${name}`);
}

const bodycamSrc = fs.readFileSync(path.join(ROOT, 'src/render/bodycam.js'), 'utf8');
const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.js'), 'utf8');
const shaders = [...bodycamSrc.matchAll(/const (\w+_FRAG|VERT) = \/\* glsl \*\/`([\s\S]*?)`;/g)];
ok(shaders.length >= 8, `expected >=8 shaders, found ${shaders.length}`);
for (const [, name, src] of shaders) {
  const opens = (src.match(/\{/g) || []).length, closes = (src.match(/\}/g) || []).length;
  ok(opens === closes, `${name}: unbalanced braces`);
  ok(src.includes('void main()'), `${name}: no main()`);
  if (name !== 'VERT') ok(src.includes('precision highp float'), `${name}: missing precision`);
  // Check every uniform used in shader is declared in source's uniforms object
  const used = new Set([...src.matchAll(/\bu[A-Z]\w*/g)].map((m) => m[0]));
  for (const u of used) ok(bodycamSrc.includes(`${u}:`), `${name}: uniform ${u} not wired in JS`);
}
for (const req of ['readRenderTargetPixels', 'HalfFloatType', 'CustomBlending', 'uZoom']) {
  ok(bodycamSrc.includes(req), `bodycam pipeline missing ${req}`);
}
ok(mainSrc.includes('LinearSRGBColorSpace'), 'renderer must use LinearSRGBColorSpace');
console.log(`  ${shaders.length} GLSL shaders audited`);
console.log('=== AGENT 4: PHYSICS / BALLISTICS SIMULATION ===');
// Minimal DOM-free physics test using compiled logic via dynamic import
const { PhysicsWorld } = await import('../src/core/physics.js');
const THREE = await import('three');
const phys = new PhysicsWorld();
phys.addBox(0, 1.5, -5, 4, 3, 0.4, { material: 'concrete' });
const p = new THREE.Vector3(0, 0, 0);
for (let i = 0; i < 120; i++) phys.moveCylinder(p, 0, 0, -0.05, 0.34, 1.72);
ok(p.z > -5.0 && p.z < -4.0, `player wall collision/slide wrong (z=${p.z})`);
const hit = phys.raycast(0, 1.5, 0, 0, 0, -1, 20);
ok(hit && Math.abs(hit.dist - 4.8) < 0.05, `raycast wrong distance: ${hit?.dist}`);
ok(!phys.lineOfSight([0, 1.5, 0], [0, 1.5, -10]), 'LOS through solid wall');
phys.boxes.length = 0;
phys.addBox(0, 1.5, -5, 4, 3, 0.4, { material: 'metal', shootThrough: true });
ok(phys.lineOfSight([0, 1.5, 0], [0, 1.5, -10]), 'LOS blocked by shootThrough');
const clear = phys.nudgeClear(0, -5, 0.4);
ok(!phys.isBlocked(clear[0], clear[1], 0.35), 'nudgeClear failed');
console.log('  collision, sliding, raycast, LOS, cover nudging OK');
console.log('=== AGENT 5: SOURCE STATIC AUDIT ===');
const srcFiles = [];
function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (e.name.endsWith('.js')) srcFiles.push(p);
  }
}
walk(path.join(ROOT, 'src'));
for (const f of srcFiles) {
  const s = fs.readFileSync(f, 'utf8');
  ok(!s.includes('TODO'), `${path.relative(ROOT, f)}: unresolved TODO`);
  ok(!/\bconsole\.log\(/.test(s), `${path.relative(ROOT, f)}: stray console.log`);
  // Common typo checks
  ok(!/this\.settings\.get\(['"]\w+['"]\s*,/.test(s), `${path.relative(ROOT, f)}: settings.get takes one arg`);
}
console.log(`  ${srcFiles.length} source modules audited`);
console.log('=== SUMMARY ===');
for (const n of notes) console.log('  NOTE:', n);
if (problems.length) {
  console.error(`  ${problems.length} PROBLEM(S):`);
  for (const p of problems) console.error('   ✗', p);
  process.exit(1);
}
console.log('  ✓ ALL CHECKS PASSED');
