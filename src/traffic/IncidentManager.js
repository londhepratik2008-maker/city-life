import { TrafficVehicle, HEADING_ANGLES, HEADING_VEC } from './trafficVehicle.js';
import { GROUND_TYPES } from './vehicleCatalog.js';
import { laneCenterPx } from './LaneFollowing.js';
import { VEHICLE_CATEGORIES } from './TrafficSpawnConfig.js';

/**
 * IncidentManager — road incidents (Phase 5 remaining-improvements):
 * a broken-down vehicle blocks a lane with warning cones for a while,
 * registering as mission-critical (protected) so ordinary cleanup never
 * recycles it mid-incident. Traffic queues behind it via the normal
 * leader-following perception (Game passes its vehicles as extras).
 */
const INCIDENT_TYPES = [GROUND_TYPES.sedan_silver, GROUND_TYPES.taxi_yellow, GROUND_TYPES.van_white];

export class IncidentManager {
  constructor(world, population = null, cfg = {}) {
    this.world = world;
    this.population = population;
    this.cfg = {
      maxIncidents: cfg.maxIncidents ?? 2,
      firstDelaySeconds: cfg.firstDelaySeconds ?? 40,
      minDelaySeconds: cfg.minDelaySeconds ?? 50,
      maxDelaySeconds: cfg.maxDelaySeconds ?? 110,
      lifeMinSeconds: cfg.lifeMinSeconds ?? 75,
      lifeMaxSeconds: cfg.lifeMaxSeconds ?? 130,
    };
    this.vehicles = []; // disabled wreck vehicles (renderer + perception)
    this.incidents = []; // {vehicle, cones:[{x,y}], expiresAt, tile}
    this.world.incidents = this.incidents;
    this._nextAt = this.cfg.firstDelaySeconds;
    this._time = 0;
    this._typeIdx = 0;
    this.stats = { spawned: 0, cleared: 0 };
  }

  _insideIntersection(tx, ty) {
    return (this.world.intersections || []).some(
      (r) => tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h,
    );
  }

  /** Try to place one incident 500–1100px from the player on a lane. */
  tryPlace(player) {
    const world = this.world;
    const ts = world.tileSize;
    for (let attempt = 0; attempt < 40; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 500 + Math.random() * 600;
      const px = player.x + Math.cos(ang) * dist;
      const py = player.y + Math.sin(ang) * dist;
      const tx = Math.floor(px / ts);
      const ty = Math.floor(py / ts);
      if (tx < 2 || ty < 2 || tx >= world.width - 2 || ty >= world.height - 2) continue;
      if (world.tileAt(tx, ty) !== 3) continue; // ROAD
      if (this._insideIntersection(tx, ty)) continue;
      const exits = [];
      for (let hi = 0; hi < 4; hi++) {
        const v = HEADING_VEC[hi];
        if (world.tileAt(tx + v.x, ty + v.y) === 3) exits.push(hi);
      }
      if (!exits.length) continue;
      const heading = exits[Math.floor(Math.random() * exits.length)];
      const lane = laneCenterPx(world, tx, ty, heading);
      // Keep clear of other incidents / live traffic.
      let crowded = false;
      for (const v of this.vehicles) {
        if (Math.hypot(v.x - lane.x, v.y - lane.y) < 160) { crowded = true; break; }
      }
      if (crowded) continue;
      const type = INCIDENT_TYPES[this._typeIdx++ % INCIDENT_TYPES.length];
      const vehicle = new TrafficVehicle(world, {
        x: lane.x,
        y: lane.y,
        angle: HEADING_ANGLES[heading],
        headingIndex: heading,
        speed: 0,
        maxSpeed: type.maxSpeed,
        targetSpeed: 0,
        type,
      });
      vehicle.damage = 100;
      vehicle.state = 'stopped';
      const cones = [];
      const ring = [
        [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1],
      ];
      for (const [dx, dy] of ring) {
        const cx = lane.tx + dx;
        const cy = lane.ty + dy;
        if (world.tileAt(cx, cy) === 3) cones.push({ x: (cx + 0.5) * ts, y: (cy + 0.5) * ts });
      }
      const incident = {
        vehicle,
        cones,
        tile: { x: lane.tx, y: lane.ty },
        expiresAt: this._time + this.cfg.lifeMinSeconds + Math.random() * (this.cfg.lifeMaxSeconds - this.cfg.lifeMinSeconds),
      };
      this.incidents.push(incident);
      this.vehicles.push(vehicle);
      if (this.population) {
        this.population.register(vehicle, {
          category: VEHICLE_CATEGORIES.MISSION_CRITICAL,
          protected: true,
          state: 'active',
        });
      }
      this.stats.spawned++;
      return incident;
    }
    return null;
  }

  update(dt, player) {
    this._time += dt || 0;
    // Expire finished incidents (tow-away): unregister + drop.
    for (let i = this.incidents.length - 1; i >= 0; i--) {
      const inc = this.incidents[i];
      if (this._time >= inc.expiresAt) {
        if (this.population) this.population.unregister(inc.vehicle);
        this.incidents.splice(i, 1);
        const vi = this.vehicles.indexOf(inc.vehicle);
        if (vi >= 0) this.vehicles.splice(vi, 1);
        this.stats.cleared++;
      }
    }
    if (player && this.incidents.length < this.cfg.maxIncidents && this._time >= this._nextAt) {
      if (this.tryPlace(player)) {
        // next incident scheduled after this one clears + gap
        this._nextAt = this._time + this.cfg.minDelaySeconds + Math.random() * (this.cfg.maxDelaySeconds - this.cfg.minDelaySeconds);
      } else {
        this._nextAt = this._time + 8; // retry soon
      }
    }
    return this.incidents;
  }
}
