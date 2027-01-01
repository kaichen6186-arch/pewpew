import * as THREE from 'three';
import { rand, clamp } from '../core/utils.js';

const MAX_PARTICLES = 900;
const POINT_VERT = /* glsl */`
attribute float aSize;
attribute float aAlpha;
varying float vAlpha;
void main() {
  vAlpha = aAlpha;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = clamp(aSize * 260.0 / max(-mv.z, 0.3), 1.0, 24.0);
}
`;
const POINT_FRAG = /* glsl */`
uniform vec3 uColor;
varying float vAlpha;
void main() {
  float d = length(gl_PointCoord - 0.5);
  float a = (1.0 - smoothstep(0.15, 0.5, d)) * vAlpha;
  if (a < 0.01) discard;
  gl_FragColor = vec4(uColor, a);
}
`;

class PointPool {
  constructor(scene, color, additive = false, max = MAX_PARTICLES) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.size = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.cursor = 0;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1));
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1));
    this.geo = geo;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) } },
      vertexShader: POINT_VERT, fragmentShader: POINT_FRAG,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }
  spawn(x, y, z, vx, vy, vz, size, life, gravity = 9.8) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.max;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.size[i] = size; this.life[i] = life; this.maxLife[i] = life;
    this.alpha[i] = 1; this.gravity[i] = gravity;
  }
  update(dt) {
    let any = false;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) { if (this.alpha[i] > 0) { this.alpha[i] = 0; any = true; } continue; }
      any = true;
      this.life[i] -= dt;
      const t = clamp(this.life[i] / this.maxLife[i], 0, 1);
      this.alpha[i] = t * t;
      const g = this.gravity[i];
      this.vel[i * 3 + 1] -= g * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.pos[i * 3 + 1] < 0.015 && g > 0) {
        this.pos[i * 3 + 1] = 0.015;
        this.vel[i * 3 + 1] *= -0.25;
        this.vel[i * 3] *= 0.6; this.vel[i * 3 + 2] *= 0.6;
      }
    }
    if (any) {
      this.geo.attributes.position.needsUpdate = true;
      this.geo.attributes.aAlpha.needsUpdate = true;
      this.geo.attributes.aSize.needsUpdate = true;
    }
  }
}

export class FX {
  constructor(scene, physics, world) {
    this.scene = scene;
    this.physics = physics;
    this.world = world;
    this.sparks = new PointPool(scene, 0xffc478, true, 450);
    this.blood = new PointPool(scene, 0x7a080a, false, 450);
    this.dust = new PointPool(scene, 0x9c968a, false, 450);
    this.smoke = new PointPool(scene, 0x565a5d, false, 200);
    this.tracers = [];
    this.tracerGeo = new THREE.BufferGeometry();
    this.tracerPos = new Float32Array(64 * 6);
    this.tracerAlpha = new Float32Array(64 * 2);
    this.tracerGeo.setAttribute('position', new THREE.BufferAttribute(this.tracerPos, 3));
    this.tracerGeo.setAttribute('aAlpha', new THREE.BufferAttribute(this.tracerAlpha, 1));
    this.tracerMat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(0xffdf9a) } },
      vertexShader: 'attribute float aAlpha; varying float vA; void main(){vA=aAlpha; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: 'varying float vA; uniform vec3 uColor; void main(){ gl_FragColor=vec4(uColor,vA); }',
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    this.tracerLines = new THREE.LineSegments(this.tracerGeo, this.tracerMat);
    this.tracerLines.frustumCulled = false;
    scene.add(this.tracerLines);

    // Brass shell casings
    this.shellMax = 60;
    const shellGeo = new THREE.CylinderGeometry(0.0045, 0.0045, 0.022, 6);
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xc49a45, metalness: 0.9, roughness: 0.28 });
    this.shells = new THREE.InstancedMesh(shellGeo, shellMat, this.shellMax);
    this.shells.frustumCulled = false;
    scene.add(this.shells);
    this.shellState = Array.from({ length: this.shellMax }, () => ({ life: 0, p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler() }));
    this.shellCursor = 0;
    this.dummy = new THREE.Object3D();
    this.explosionLights = [];
  }
  spawnTracer(from, to, friendly = true) {
    if (this.tracers.length >= 64) this.tracers.shift();
    this.tracers.push({ from: from.clone(), to: to.clone(), life: 0.075, max: 0.075, friendly });
  }
  spawnShell(pos, right, up, forward) {
    const sh = this.shellState[this.shellCursor];
    this.shellCursor = (this.shellCursor + 1) % this.shellMax;
    sh.life = 2.2;
    sh.p.copy(pos);
    sh.v.copy(right).multiplyScalar(rand(1.3, 2.5)).addScaledVector(up, rand(1.0, 2.0)).addScaledVector(forward, rand(-0.4, 0.3));
    sh.r.set(rand(0, 6), rand(0, 6), rand(0, 6));
  }
  spawnImpact(point, normal, material = 'concrete', blood = false) {
    const [x, y, z] = point, [nx, ny, nz] = normal;
    if (blood) {
      for (let i = 0; i < 13; i++) {
        this.blood.spawn(x, y, z, nx * rand(0.5, 2.2) + rand(-1.4, 1.4),
          ny * rand(0.5, 2) + rand(0.3, 2.0), nz * rand(0.5, 2.2) + rand(-1.4, 1.4),
          rand(0.012, 0.035), rand(0.35, 0.8), 11);
      }
      this.world.addDecal(point, normal, 'blood');
      return;
    }
    const isMetal = material === 'metal' || material === 'vehicle' || material === 'barrel';
    const count = isMetal ? 11 : 8;
    for (let i = 0; i < count; i++) {
      const vx = nx * rand(0.6, 3.0) + rand(-1.5, 1.5);
      const vy = ny * rand(0.6, 2.5) + rand(0.2, 2.2);
      const vz = nz * rand(0.6, 3.0) + rand(-1.5, 1.5);
      (isMetal ? this.sparks : this.dust).spawn(x, y, z, vx, vy, vz,
        isMetal ? rand(0.008, 0.018) : rand(0.02, 0.055),
        isMetal ? rand(0.16, 0.42) : rand(0.45, 1.1), isMetal ? 12 : 2.5);
    }
    this.dust.spawn(x + nx * 0.03, y + ny * 0.03, z + nz * 0.03, rand(-0.3, 0.3), rand(0.1, 0.5), rand(-0.3, 0.3), 0.12, 0.9, -0.2);
    this.world.addDecal(point, normal, 'bullet');
  }
  spawnMuzzleSmoke(pos, dir) {
    // More smoke particles for dramatic bodycam muzzle blast
    for (let i = 0; i < 5; i++) {
      this.smoke.spawn(pos.x + dir.x * 0.1, pos.y + dir.y * 0.1, pos.z + dir.z * 0.1,
        dir.x * rand(0.6, 2.0) + rand(-0.4, 0.4), rand(0.2, 0.7), dir.z * rand(0.6, 2.0) + rand(-0.4, 0.4),
        rand(0.1, 0.22), rand(0.4, 0.85), -0.35);
    }
    // Hot gas particles that illuminate the smoke
    for (let i = 0; i < 6; i++) {
      this.sparks.spawn(pos.x, pos.y, pos.z,
        dir.x * rand(4, 10) + rand(-1.5, 1.5), dir.y * rand(4, 10) + rand(-1.5, 1.5), dir.z * rand(4, 10) + rand(-1.5, 1.5),
        rand(0.006, 0.015), rand(0.04, 0.12), 4);
    }
  }
  spawnExplosion(point, radius = 4) {
    // More dramatic explosion with layered particle types
    for (let i = 0; i < 55; i++) {
      const a = rand(0, 6.28), e = rand(-0.3, 1.4), sp = rand(3, 14);
      this.sparks.spawn(point[0], point[1], point[2], Math.cos(a) * sp, Math.sin(e) * sp, Math.sin(a) * sp,
        rand(0.02, 0.07), rand(0.25, 0.8), 9);
    }
    // Dense core smoke
    for (let i = 0; i < 35; i++) {
      const a = rand(0, 6.28), sp = rand(0.5, 4);
      this.smoke.spawn(point[0], point[1] + 0.2, point[2], Math.cos(a) * sp, rand(0.5, 3.2), Math.sin(a) * sp,
        rand(0.3, 0.65), rand(1.2, 2.6), -0.6);
    }
    // Ground dust ring
    for (let i = 0; i < 30; i++) {
      const a = rand(0, 6.28), sp = rand(1.5, 7);
      this.dust.spawn(point[0], point[1], point[2], Math.cos(a) * sp, rand(0.6, 4.0), Math.sin(a) * sp,
        rand(0.12, 0.35), rand(0.9, 2.0), 1.8);
    }
    this.world.addDecal([point[0], 0.02, point[2]], [0, 1, 0], 'scorch');
    // Much brighter explosion light
    const l = new THREE.PointLight(0xff9640, 140, radius * 5, 1.8);
    l.position.set(point[0], point[1] + 0.5, point[2]);
    this.scene.add(l);
    this.explosionLights.push({ light: l, life: 0.28 });
    // Secondary flash
    const l2 = new THREE.PointLight(0xffd090, 60, radius * 3, 2);
    l2.position.set(point[0], point[1] + 1.5, point[2]);
    this.scene.add(l2);
    this.explosionLights.push({ light: l2, life: 0.15 });
  }
  update(dt) {
    this.sparks.update(dt);
    this.blood.update(dt);
    this.dust.update(dt);
    this.smoke.update(dt);
    // Tracers
    let ti = 0;
    for (let i = this.tracers.length - 1; i >= 0; i--) {
      const t = this.tracers[i];
      t.life -= dt;
      if (t.life <= 0) { this.tracers.splice(i, 1); continue; }
      const a = (t.life / t.max) * 0.85;
      const o = ti * 6;
      this.tracerPos[o] = t.from.x; this.tracerPos[o + 1] = t.from.y; this.tracerPos[o + 2] = t.from.z;
      this.tracerPos[o + 3] = t.to.x; this.tracerPos[o + 4] = t.to.y; this.tracerPos[o + 5] = t.to.z;
      this.tracerAlpha[ti * 2] = a; this.tracerAlpha[ti * 2 + 1] = a * 0.2;
      ti++;
    }
    this.tracerGeo.setDrawRange(0, ti * 2);
    this.tracerGeo.attributes.position.needsUpdate = true;
    this.tracerGeo.attributes.aAlpha.needsUpdate = true;
    // Shells
    for (let i = 0; i < this.shellMax; i++) {
      const sh = this.shellState[i];
      if (sh.life <= 0) { this.dummy.scale.setScalar(0.0001); this.dummy.position.set(0, -10, 0); }
      else {
        sh.life -= dt;
        sh.v.y -= 12 * dt;
        sh.p.addScaledVector(sh.v, dt);
        if (sh.p.y < 0.012) {
          sh.p.y = 0.012;
          sh.v.y *= -0.35; sh.v.x *= 0.6; sh.v.z *= 0.6;
          sh.r.x += 8 * dt; sh.r.z += 6 * dt;
        }
        this.dummy.position.copy(sh.p);
        this.dummy.rotation.copy(sh.r);
        this.dummy.scale.setScalar(1);
      }
      this.dummy.updateMatrix();
      this.shells.setMatrixAt(i, this.dummy.matrix);
    }
    this.shells.instanceMatrix.needsUpdate = true;
    // Explosion lights
    for (let i = this.explosionLights.length - 1; i >= 0; i--) {
      const e = this.explosionLights[i];
      e.life -= dt;
      e.light.intensity = Math.max(0, e.life * 400);
      if (e.life <= 0) { this.scene.remove(e.light); this.explosionLights.splice(i, 1); }
    }
  }
}
