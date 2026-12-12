import { TrafficVehicle } from '../traffic/trafficVehicle.js';
import { GROUND_TYPES } from '../traffic/vehicleCatalog.js';

/**
 * BusRouteManager (Classic Expansion) — city buses looping a fixed route
 * through the four bus-stop props, following real RoadGraph paths between
 * stops (the same A* the race circuits use).
 *
 * Buses are kinematic route followers, deliberately NOT part of the
 * civilian spawn pool: they can't be recycled out of service. They are
 * still TrafficVehicles, so the player can enter & drive one — when the
 * player is driving a bus, Game awards a bonus per stop reached.
 */

const BUS_SPEED = 58; // px/s along the route polyline
const DWELL_S = 4;

export class BusRouteManager {
  constructor(world, roadGraph, stops, { onEvent = null, busCount = 2 } = {}) {
    this.world = world;
    this.onEvent = onEvent;
    this.stops = stops.map((s) => ({ name: s.name, x: s.x, y: s.y }));
    this.points = this._buildLoopPath(roadGraph);
    this._measure();
    // Route distance of each stop = nearest point on the loop.
    for (const stop of this.stops) stop.routeDist = this._nearestDist(stop.x, stop.y);

    this.vehicles = [];
    const type = GROUND_TYPES.bus_blue;
    for (let i = 0; i < busCount; i++) {
      const dist = (this.totalLength * i) / busCount;
      const p = this.pointAt(dist);
      const v = new TrafficVehicle(world, { x: p.x, y: p.y, angle: p.angle, type });
      v.isBus = true;
      v.routeDist = dist;
      v.dwellT = 0;
      v.dwellStop = null;
      v._lastStopIdx = -1;
      v._playerStopAwarded = new Set();
      this.vehicles.push(v);
    }
  }

  _buildLoopPath(graph) {
    const ts = this.world.tileSize;
    const pts = [];
    const n = this.stops.length;
    for (let i = 0; i < n; i++) {
      const a = this.stops[i];
      const b = this.stops[(i + 1) % n];
      const path = graph && graph.findPath(
        { x: Math.floor(a.x / ts), y: Math.floor(a.y / ts) },
        { x: Math.floor(b.x / ts), y: Math.floor(b.y / ts) },
      );
      const leg = path && path.length > 1
        ? path.map((t) => ({ x: (t.x + 0.5) * ts, y: (t.y + 0.5) * ts }))
        : [{ x: a.x, y: a.y }, { x: b.x, y: b.y }];
      for (const p of leg) {
        const last = pts[pts.length - 1];
        if (!last || Math.hypot(p.x - last.x, p.y - last.y) > 1) pts.push(p);
      }
    }
    return pts;
  }

  _measure() {
    this._cum = [0];
    let total = 0;
    for (let i = 1; i <= this.points.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i % this.points.length];
      total += Math.hypot(b.x - a.x, b.y - a.y);
      this._cum.push(total);
    }
    this.totalLength = total;
  }

  _nearestDist(x, y) {
    let best = Infinity;
    let bestD = 0;
    for (let i = 1; i < this._cum.length; i++) {
      const a = this.points[i - 1];
      const b = this.points[i % this.points.length];
      const dx = b.x - a.x, dy = b.y - a.y;
      const len2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / len2));
      const d = Math.hypot(x - (a.x + dx * t), y - (a.y + dy * t));
      if (d < best) { best = d; bestD = this._cum[i - 1] + Math.sqrt(len2) * t; }
    }
    return bestD;
  }

  /** Position + heading at a route distance (wraps around the loop). */
  pointAt(dist) {
    const d = ((dist % this.totalLength) + this.totalLength) % this.totalLength;
    let i = 1;
    while (i < this._cum.length && this._cum[i] < d) i++;
    const a = this.points[i - 1];
    const b = this.points[i % this.points.length];
    const segLen = this._cum[i] - this._cum[i - 1] || 1;
    const t = (d - this._cum[i - 1]) / segLen;
    return {
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      angle: Math.atan2(b.x - a.x, -(b.y - a.y)),
    };
  }

  _emit(ev) { if (this.onEvent) { try { this.onEvent(ev); } catch { /* listener never breaks transit */ } } }

  /** Stop a bus is currently dwelling at (or null). */
  busAtStop(stop) {
    return this.vehicles.find((v) => v.dwellStop === stop) || null;
  }

  /** Nearest bus to a point (for "call bus" / boarding checks). */
  nearestBus(x, y) {
    let best = null, bd = Infinity;
    for (const v of this.vehicles) {
      const d = Math.hypot(v.x - x, v.y - y);
      if (d < bd) { bd = d; best = v; }
    }
    return best;
  }

  stopByName(name) { return this.stops.find((s) => s.name === name) || null; }
  stopNear(x, y, radius = 90) {
    let best = null, bd = radius;
    for (const s of this.stops) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) { bd = d; best = s; }
    }
    return best;
  }

  /** Bring the nearest bus to this stop's route point ("call bus"). */
  callBus(stop) {
    const v = this.nearestBus(stop.x, stop.y);
    if (!v) return null;
    v.routeDist = stop.routeDist;
    v.dwellT = 0;
    v.dwellStop = null;
    const p = this.pointAt(v.routeDist);
    v.x = p.x; v.y = p.y; v.angle = p.angle;
    return v;
  }

  update(dt, ctx = {}) {
    for (const v of this.vehicles) {
      if ((v.damage || 0) >= 100) { v.speed = 0; continue; }
      const playerDriven = ctx.playerDrivenBus === v || v.playerControlled;
      if (playerDriven) {
        // Player drives: only award stop bonuses as they roll through stops.
        const d = ((v.routeDist % this.totalLength) + this.totalLength) % this.totalLength;
        this.stops.forEach((stop, i) => {
          const dd = Math.min(Math.abs(stop.routeDist - d), this.totalLength - Math.abs(stop.routeDist - d));
          if (dd < 60 && !v._playerStopAwarded.has(i)) {
            v._playerStopAwarded.add(i);
            this._emit({ type: 'playerStop', bus: v, stop });
          }
        });
        v.routeDist = this._nearestDist(v.x, v.y);
        continue;
      }
      if (v.dwellT > 0) {
        v.dwellT -= dt;
        v.speed = 0;
        if (v.dwellT <= 0) v.dwellStop = null;
        continue;
      }
      v.routeDist += BUS_SPEED * dt;
      const p = this.pointAt(v.routeDist);
      v.x = p.x; v.y = p.y; v.angle = p.angle;
      v.speed = BUS_SPEED;
      // Stop arrival? (route-distance based: stops sit on sidewalks a few
      // dozen px from the snapped road point the bus actually passes.)
      const myDist = ((v.routeDist % this.totalLength) + this.totalLength) % this.totalLength;
      this.stops.forEach((stop, i) => {
        if (v._lastStopIdx === i) return;
        const raw = Math.abs(stop.routeDist - myDist);
        const dd = Math.min(raw, this.totalLength - raw);
        if (dd < 64) {
          v._lastStopIdx = i;
          v.dwellT = DWELL_S;
          v.dwellStop = stop;
          v._playerStopAwarded.clear();
          this._emit({ type: 'arrived', bus: v, stop });
        }
      });
      if (v._lastStopIdx >= 0 && this.stops[v._lastStopIdx]) {
        const raw = Math.abs(this.stops[v._lastStopIdx].routeDist - myDist);
        if (Math.min(raw, this.totalLength - raw) > 180) v._lastStopIdx = -1;
      }
    }
  }
}
