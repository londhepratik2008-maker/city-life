import {
  rectPx,
  pointInRectPx,
  distanceToStopLine,
  pathAlignedWithRect,
} from './LaneFollowing.js';

/**
 * IntersectionManager — junction occupancy and entry reservations.
 *
 * Only vehicles within perception range of a junction rect are examined
 * (no full-map searches). A vehicle reserves entry by being granted
 * `canEnter`: no perpendicular traffic is inside the junction and it is
 * not at capacity. Once a vehicle's centre is inside the rect it is
 * committed (occupant) until it leaves.
 */
export class IntersectionManager {
  constructor(world, lights = null) {
    this.world = world;
    this.lights = lights;
    this.rects = (world.intersections || []).map((rect) => ({
      rect,
      bounds: rectPx(rect, world.tileSize),
      occupants: [],
    }));
    this._byRect = new Map(this.rects.map((r) => [r.rect, r]));
    // Tile -> rect record (O(1) occupancy lookups, Phase 5 spatial indexing).
    this._byTile = new Map();
    for (const r of this.rects) {
      for (let ty = r.rect.y; ty < r.rect.y + r.rect.h; ty++) {
        for (let tx = r.rect.x; tx < r.rect.x + r.rect.w; tx++) {
          this._byTile.set(`${tx},${ty}`, r);
        }
      }
    }
  }

  recordFor(rect) {
    return this._byRect.get(rect) || null;
  }

  /** Rebuild occupancy for this frame from the civilian vehicle list. */
  update(vehicles) {
    for (const r of this.rects) r.occupants.length = 0;
    const ts = this.world.tileSize;
    for (const v of vehicles) {
      const tx = Math.floor(v.x / ts);
      const ty = Math.floor(v.y / ts);
      const rec = this._byTile.get(`${tx},${ty}`);
      if (rec) {
        if (pointInRectPx(v.x, v.y, rec.bounds, 6)) rec.occupants.push(v);
      }
    }
  }

  occupantsOf(rect) {
    const r = this._byRect.get(rect);
    return r ? r.occupants : [];
  }

  /**
   * Nearest junction this vehicle is approaching (or inside), within
   * `rangePx` of the stop line. Returns null when no junction is near.
   */
  approachInfo(vehicle, rangePx = 300) {
    const ts = this.world.tileSize;
    let best = null;
    for (const r of this.rects) {
      const inside = pointInRectPx(vehicle.x, vehicle.y, r.bounds, 6);
      if (!inside) {
        if (!pathAlignedWithRect(vehicle, r.rect, ts, 56)) continue;
        const dist = distanceToStopLine(vehicle, r.rect, ts, 10);
        if (dist < -24 || dist > rangePx) continue;
        if (!best || dist < best.distToLine) {
          best = { record: r, rect: r.rect, distToLine: dist, inside: false };
        }
      } else if (!best) {
        best = { record: r, rect: r.rect, distToLine: -1, inside: true };
      }
    }
    if (!best) return null;
    const controller = this.lights ? this.lights.controllers.find((c) => c.rect === best.rect) || null : null;
    return { ...best, controller };
  }

  /**
   * Entry reservation check: may `vehicle` (heading h) enter this
   * junction now? Perpendicular occupants conflict; same-axis streams
   * may share. Already-inside vehicles always may proceed (committed).
   */
  canEnter(vehicle, rect, capacity = 8) {
    const r = this._byRect.get(rect);
    if (!r) return true;
    if (r.occupants.includes(vehicle)) return true;
    if (r.occupants.length >= capacity) return false;
    const ns = (h) => h === 0 || h === 2;
    const vehNS = ns(vehicle.headingIndex ?? 0);
    for (const o of r.occupants) {
      if (o === vehicle) continue;
      if (ns(o.headingIndex ?? 0) !== vehNS) return false;
    }
    return true;
  }
}
