import { TileType } from '../world/tileTypes.js';

/**
 * PedestrianManager — lightweight sidewalk pedestrians (Phase 5).
 *
 * Pedestrians walk the tile network of walkable surfaces (sidewalks,
 * plazas, park paths, boardwalk/sand) around the player, so they never
 * need road-crossing logic: routes stay on pedestrian tiles by choosing
 * adjacent walkable tiles. They sidestep away from approaching vehicles.
 * Plain pooled objects; rendering is procedural in the renderer.
 */
const WALKABLE = new Set([
  TileType.SIDEWALK,
  TileType.PLAZA,
  TileType.PARK_PATH,
  TileType.SAND,
  TileType.WOOD,
]);

export class PedestrianManager {
  constructor(world, { max = 42 } = {}) {
    this.world = world;
    this.max = max;
    this.active = [];
    this._pool = [];
    this.stats = { spawned: 0, recycled: 0 };
  }

  get vehicles() {
    return this.active;
  }

  get count() {
    return this.active.length;
  }

  _walkable(tx, ty) {
    const w = this.world;
    if (tx < 1 || ty < 1 || tx >= w.width - 1 || ty >= w.height - 1) return false;
    if (!WALKABLE.has(w.tileAt(tx, ty))) return false;
    const ts = w.tileSize;
    return !w.isSolidAtPixel((tx + 0.5) * ts, (ty + 0.5) * ts);
  }

  _acquire() {
    return this._pool.pop() || {
      x: 0, y: 0, tx: 0, ty: 0, prevTx: -1, prevTy: -1,
      angle: 0, speed: 40, variant: 0, bobPhase: 0, moving: false,
    };
  }

  _release(ped) {
    this._pool.push(ped);
    this.stats.recycled++;
  }

  _nextTile(ped) {
    const dirs = [
      [1, 0], [-1, 0], [0, 1], [0, -1],
    ];
    const options = [];
    for (const [dx, dy] of dirs) {
      const nx = ped.tx + dx;
      const ny = ped.ty + dy;
      if (nx === ped.prevTx && ny === ped.prevTy) continue;
      if (this._walkable(nx, ny)) options.push({ x: nx, y: ny, dx, dy });
    }
    if (!options.length) {
      // Dead end on the walkable network: backtrack.
      if (this._walkable(ped.prevTx, ped.prevTy)) return { x: ped.prevTx, y: ped.prevTy };
      return null;
    }
    // Bias toward continuing straight.
    const straight = options.filter((o) => Math.abs(o.dx - Math.round(Math.sin(ped.angle))) + Math.abs(o.dy - Math.round(-Math.cos(ped.angle))) === 0);
    if (straight.length && Math.random() < 0.55) return straight[0];
    return options[Math.floor(Math.random() * options.length)];
  }

  _spawnNear(centre) {
    const ts = this.world.tileSize;
    for (let attempt = 0; attempt < 24; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 180 + Math.random() * 670;
      const tx = Math.floor((centre.x + Math.cos(ang) * dist) / ts);
      const ty = Math.floor((centre.y + Math.sin(ang) * dist) / ts);
      if (!this._walkable(tx, ty)) continue;
      const ped = this._acquire();
      ped.tx = tx;
      ped.ty = ty;
      ped.prevTx = -1;
      ped.prevTy = -1;
      ped.x = (tx + 0.5) * ts + (Math.random() * 2 - 1) * 6;
      ped.y = (ty + 0.5) * ts + (Math.random() * 2 - 1) * 6;
      ped.speed = 30 + Math.random() * 24;
      ped.variant = Math.floor(Math.random() * 100000);
      ped.angle = Math.random() * Math.PI * 2;
      this.active.push(ped);
      this.stats.spawned++;
      return true;
    }
    return false;
  }

  update(dt, centre, vehicles = []) {
    if (!centre) return this.active;
    while (this.active.length < this.max) {
      if (!this._spawnNear(centre)) break;
    }
    const ts = this.world.tileSize;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const ped = this.active[i];
      const dcx = ped.x - centre.x;
      const dcy = ped.y - centre.y;
      if (dcx * dcx + dcy * dcy > 1150 * 1150) {
        this.active.splice(i, 1);
        this._release(ped);
        continue;
      }

      // Flee: nearest vehicle closing within 58px → step aside.
      let threat = null;
      let threatD2 = 58 * 58;
      for (const v of vehicles) {
        if (!v || !Number.isFinite(v.x)) continue;
        const dx = v.x - ped.x;
        const dy = v.y - ped.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < threatD2) { threatD2 = d2; threat = v; }
      }

      let target = null;
      let speedMul = 1;
      if (threat) {
        // Choose the adjacent walkable tile farthest from the threat.
        let best = null;
        let bestScore = -Infinity;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
          const nx = ped.tx + dx;
          const ny = ped.ty + dy;
          if ((dx || dy) && !this._walkable(nx, ny)) continue;
          const wx = (nx + 0.5) * ts;
          const wy = (ny + 0.5) * ts;
          const score = Math.hypot(wx - threat.x, wy - threat.y);
          if (score > bestScore) { bestScore = score; best = { x: wx, y: wy, tx: nx, ty: ny }; }
        }
        if (best) { target = best; speedMul = 1.7; }
      }
      if (!target) {
        target = this._nextTile(ped);
        if (!target) continue;
        target = { x: (target.x + 0.5) * ts, y: (target.y + 0.5) * ts, tx: target.x, ty: target.y };
      }

      const dx = target.x - ped.x;
      const dy = target.y - ped.y;
      const d = Math.hypot(dx, dy);
      ped.moving = d > 2;
      if (ped.moving) {
        const step = Math.min(d, ped.speed * speedMul * dt);
        ped.x += (dx / d) * step;
        ped.y += (dy / d) * step;
        ped.angle = Math.atan2(dx, -dy);
        ped.bobPhase += dt * (4 + ped.speed * 0.12) * speedMul;
        if (d <= Math.max(3, ped.speed * speedMul * dt)) {
          ped.prevTx = ped.tx;
          ped.prevTy = ped.ty;
          ped.tx = target.tx;
          ped.ty = target.ty;
        }
      }
    }
    return this.active;
  }
}
