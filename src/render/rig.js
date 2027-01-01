import * as THREE from 'three';
import { clamp, damp, lerp, springStep, wrapAngle } from '../core/utils.js';

/** Chest-mounted body camera rig. The motion is what sells "worn footage". */
export class BodycamRig {
  constructor(camera, settings) {
    this.camera = camera;
    this.settings = settings;
    this.yaw = 0;
    this.pitch = 0;
    this.camYaw = 0;
    this.camYawVel = 0;
    this.camPitch = 0;
    this.yawSpring = { x: 0, v: 0 };
    this.pitchSpring = { x: 0, v: 0 };
    this.kick = { x: 0, v: 0 };
    this.stride = 0;
    this.phase = 0;
    this.roll = 0;
    this.lean = 0;
    this.breatheT = 0;
    this.recoilPitch = 0;
    this.recoilYaw = 0;
    this.shake = 0;
    this.shakeT = 0;
    this.deathT = 0;
    this.lastPos = new THREE.Vector3();
    this.onFootstep = null;
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._fwd = new THREE.Vector3();
    this._right = new THREE.Vector3();
  }

  reset(x, y, z, yaw = 0) {
    this.yaw = yaw; this.pitch = 0;
    this.camYaw = yaw; this.camPitch = 0;
    this.yawSpring = { x: yaw, v: 0 };
    this.pitchSpring = { x: 0, v: 0 };
    this.camYawVel = 0;
    this.kick = { x: 0, v: 0 };
    this.stride = 0; this.phase = 0; this.roll = 0; this.lean = 0;
    this.recoilPitch = this.recoilYaw = this.shake = this.deathT = 0;
    this.lastPos.set(x, y, z);
  }

  addLook(dx, dy) {
    const s = this.settings;
    const sens = s.get('sens');
    this.yaw -= dx * sens;
    this.pitch -= dy * sens * (s.get('invertY') ? -1 : 1);
    this.pitch = clamp(this.pitch, -1.35, 1.35);
  }

  addRecoil(pitch, yaw) {
    this.recoilPitch += pitch;
    this.recoilYaw += yaw;
  }

  addShake(amount) {
    this.shake = Math.min(1.5, this.shake + amount * this.settings.get('damageShake'));
  }

  update(dt, player) {
    const mot = this.settings.get('cameraMotion');
    const run = player.sprinting ? 1.6 : 1.0;
    const speed = player.horizontalSpeed || 0;
    this.breatheT += dt;
    this.shakeT += dt;

    // Recoil recovery
    this.recoilPitch = damp(this.recoilPitch, 0, 9.5, dt);
    this.recoilYaw = damp(this.recoilYaw, 0, 8.0, dt);
    this.shake = damp(this.shake, 0, 6.5, dt);

    // Spring chase for look (underdamped → overshoot and settle)
    const prevYaw = this.camYaw;
    this.camYaw = springStep(this.yawSpring, this.yaw, 17, 0.62, dt) + this.recoilYaw;
    this.camPitch = springStep(this.pitchSpring, (this.pitch + this.recoilPitch) * 0.72, 15, 0.6, dt);
    this.camYawVel = (this.camYaw - prevYaw) / Math.max(dt, 0.0001);

    // Stride & footfalls
    const moved = Math.hypot(player.pos.x - this.lastPos.x, player.pos.z - this.lastPos.z);
    this.lastPos.copy(player.pos);
    if (!player.dead) {
      const stepLen = player.sprinting ? 1.45 : 0.95;
      this.stride += moved / stepLen;
      const whole = Math.floor(this.stride);
      if (whole > Math.floor(this.phase / Math.PI)) {
        // Heavier footfall impact for bodycam realism
        this.kick.v -= (player.sprinting ? 1.8 : 0.9) * Math.min(1, speed / 1.2) * mot;
        // Lateral sway impulse on each footstep
        this.kick.x += (Math.random() > 0.5 ? 0.004 : -0.004) * Math.min(1, speed / 1.5) * mot;
        if (this.onFootstep) this.onFootstep(player.sprinting);
      }
      this.phase = this.stride * Math.PI;
    }

    // Footfall kick spring
    springStep(this.kick, 0, Math.sqrt(140), 13 / (2 * Math.sqrt(140)), dt);

    const amount = Math.min(1, speed / 1.5) * mot;
    const bob = -(0.5 + 0.5 * Math.cos(2 * this.phase)) * 0.017 * amount * (player.sprinting ? 1.6 : 1);
    const sway = Math.sin(this.phase) * 0.018 * amount * (player.sprinting ? 1.6 : 1);
    const yawWobble = Math.sin(this.phase) * 0.012 * amount;
    const targetRoll = (Math.sin(this.phase) * 0.016 * amount * (player.sprinting ? 1.7 : 1) - this.camYawVel * 0.012) * mot;
    this.roll = damp(this.roll, targetRoll, 12, dt);
    const breathe = Math.sin(1.6 * this.breatheT) * 0.004 * mot;
    // Subtle handheld micro-tremor — a bodycam never sits perfectly still
    // More pronounced tremor at edges of movement, simulating real wearable camera
    const tremor = (Math.sin(this.shakeT * 11.3) * 0.5 + Math.sin(this.shakeT * 18.7) * 0.3 +
      Math.sin(this.shakeT * 27.1) * 0.15) * 0.0018 * mot;
    const tremorY = Math.cos(this.shakeT * 14.1) * 0.0014 * mot;

    // Lean
    this.lean = damp(this.lean, player.lean * 0.34 * mot, 10, dt);

    // High-frequency shake
    const sh = this.shake * 0.035 * mot;
    const sx = (Math.sin(this.shakeT * 57.3) + Math.sin(this.shakeT * 93.7)) * 0.5 * sh;
    const sy = (Math.sin(this.shakeT * 71.1) + Math.cos(this.shakeT * 111.9)) * 0.5 * sh;

    const baseH = player.crouching ? 1.06 : 1.42;
    let height = baseH + bob + breathe + this.kick.x * 0.05 + sy;
    let lateral = sway + this.lean * 0.45 + tremor;
    let pitch = this.camPitch + this.kick.x * 0.06 + sx * 1.4 + tremorY;
    let yaw = this.camYaw + yawWobble + tremor * 0.6;
    let roll = this.roll + this.lean * 0.5 + sx * 0.8;

    if (player.dead) {
      this.deathT = Math.min(1, this.deathT + dt * 2.2);
      const t = this.deathT;
      height = lerp(height, 0.22, t);
      pitch = lerp(pitch, -0.35, t);
      roll = lerp(roll, 1.32, t);
      lateral *= 1 - t;
    }

    // Chest offset: 0.12m forward of spine center
    this._fwd.set(-Math.sin(yaw), 0, -Math.cos(yaw));
    this._right.set(Math.cos(yaw), 0, -Math.sin(yaw));
    this.camera.position.set(
      player.pos.x + this._fwd.x * 0.12 + this._right.x * lateral,
      player.pos.y + height,
      player.pos.z + this._fwd.z * 0.12 + this._right.z * lateral,
    );
    this._euler.set(pitch, yaw, roll, 'YXZ');
    this.camera.quaternion.setFromEuler(this._euler);

    // Wide source camera FOV for the fisheye: 2 * atan(tan(69°) / aspect)
    const aspect = this.camera.aspect || 16 / 9;
    const fov = 2 * Math.atan(2.60509 / aspect) * 180 / Math.PI;
    if (Math.abs(this.camera.fov - fov) > 0.01) {
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }
}
