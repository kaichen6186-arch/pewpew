import { rayAABB, clamp } from './utils.js';

export class PhysicsWorld {
  constructor() {
    this.boxes = [];     // { min:[x,y,z], max:[x,y,z], tag, shootThrough, material }
    this.spawnPoints = { ally: [], enemy: [], zombie: [], player: [] };
    this.coverPoints = [];
  }
  addBox(cx, cy, cz, sx, sy, sz, opts = {}) {
    const b = {
      min: [cx - sx / 2, cy - sy / 2, cz - sz / 2],
      max: [cx + sx / 2, cy + sy / 2, cz + sz / 2],
      tag: opts.tag || 'wall',
      shootThrough: !!opts.shootThrough,
      material: opts.material || 'concrete',
      isCover: !!opts.cover,
    };
    this.boxes.push(b);
    return b;
  }
  /** Resolve a vertical cylinder (pos = Vector3 feet position) against all AABBs */
  moveCylinder(pos, dx, dy, dz, radius = 0.34, height = 1.72) {
    const stepUp = 0.34;
    const axes = ['x', 'z'];
    const deltas = [dx, dz];
    for (let ai = 0; ai < 2; ai++) {
      const axis = axes[ai];
      const other = axes[1 - ai];
      const delta = deltas[ai];
      if (Math.abs(delta) < 1e-7) continue;
      const old = pos[axis];
      pos[axis] += delta;
      for (const b of this.boxes) {
        if (b.min[1] > pos.y + height - 0.05 || b.max[1] < pos.y + stepUp) continue;
        const ox = Math.min(pos.x + radius, b.max[0]) - Math.max(pos.x - radius, b.min[0]);
        const oz = Math.min(pos.z + radius, b.max[2]) - Math.max(pos.z - radius, b.min[2]);
        if (ox <= 0 || oz <= 0) continue;
        const top = b.max[1];
        if (top - pos.y <= stepUp && top - pos.y > 0) {
          pos.y = top; // step onto low obstacle
          continue;
        }
        const idx = axis === 'x' ? 0 : 2;
        pos[axis] = delta > 0 ? b.min[idx] - radius : b.max[idx] + radius;
        if (axis === 'x' && pos.z + radius > b.min[2] && pos.z - radius < b.max[2]) pos.x = old;
        if (axis === 'z' && pos.x + radius > b.min[0] && pos.x - radius < b.max[0]) pos[axis] = old;
      }
    }
    // Vertical: ground at y=0, allow landing on box tops
    let ground = 0;
    for (const b of this.boxes) {
      if (pos.x + radius <= b.min[0] || pos.x - radius >= b.max[0]) continue;
      if (pos.z + radius <= b.min[2] || pos.z - radius >= b.max[2]) continue;
      if (b.max[1] <= pos.y + 0.08 && b.max[1] > ground) ground = b.max[1];
    }
    pos.y += dy;
    if (pos.y <= ground) { pos.y = ground; this.grounded = true; }
    else this.grounded = false;
    // Ceiling check
    for (const b of this.boxes) {
      if (pos.x + radius <= b.min[0] || pos.x - radius >= b.max[0]) continue;
      if (pos.z + radius <= b.min[2] || pos.z - radius >= b.max[2]) continue;
      if (b.min[1] > pos.y + 0.1 && b.min[1] < pos.y + height) {
        pos.y = Math.min(pos.y, b.min[1] - height);
        if (dy > 0) this.velY = 0;
      }
    }
    return this.grounded;
  }
  /** Raycast against all solid AABBs; returns {dist, point, normal, box} or null */
  raycast(ox, oy, oz, dx, dy, dz, maxDist = 200, ignoreShootThrough = false) {
    let best = maxDist, hit = null;
    const len = Math.hypot(dx, dy, dz) || 1;
    dx /= len; dy /= len; dz /= len;
    for (const b of this.boxes) {
      if (ignoreShootThrough && b.shootThrough) continue;
      const t = rayAABB(ox, oy, oz, dx, dy, dz, b);
      if (t < best && t >= 0) {
        best = t;
        const px = ox + dx * t, py = oy + dy * t, pz = oz + dz * t;
        // Determine hit face normal
        let nx = 0, ny = 0, nz = 0;
        const eps = 0.02;
        if (Math.abs(px - b.min[0]) < eps) nx = -1;
        else if (Math.abs(px - b.max[0]) < eps) nx = 1;
        else if (Math.abs(py - b.min[1]) < eps) ny = -1;
        else if (Math.abs(py - b.max[1]) < eps) ny = 1;
        else if (Math.abs(pz - b.min[2]) < eps) nz = -1;
        else nz = 1;
        hit = { dist: t, point: [px, py, pz], normal: [nx, ny, nz], box: b };
      }
    }
    return hit;
  }
  lineOfSight(a, b, pad = 0) {
    const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
    const dist = Math.hypot(dx, dy, dz);
    if (dist < 0.01) return true;
    const hit = this.raycast(a[0], a[1], a[2], dx, dy, dz, dist - pad, true);
    return !hit;
  }
  /** Simple 2D steering obstacle check for AI */
  isBlocked(x, z, radius = 0.4, y = 0.2) {
    for (const b of this.boxes) {
      if (b.min[1] > y + 1.5 || b.max[1] < y) continue;
      if (x + radius > b.min[0] && x - radius < b.max[0] &&
          z + radius > b.min[2] && z - radius < b.max[2]) return true;
    }
    return false;
  }
  /** Find nearest clear position along a segment near a target point */
  nudgeClear(x, z, radius = 0.4, y = 0.2) {
    if (!this.isBlocked(x, z, radius, y)) return [x, z];
    for (let r = 0.5; r <= 4; r += 0.5) {
      for (let a = 0; a < 12; a++) {
        const ang = a / 12 * Math.PI * 2;
        const nx = x + Math.cos(ang) * r, nz = z + Math.sin(ang) * r;
        if (!this.isBlocked(nx, nz, radius, y) && Math.abs(nx) < 38 && Math.abs(nz) < 38) return [nx, nz];
      }
    }
    return [clamp(x, -36, 36), clamp(z, -36, 36)];
  }
}
