import { TrafficVehicle } from '../traffic/trafficVehicle.js';
import { GROUND_TYPES } from '../traffic/vehicleCatalog.js';
import { headingBetween } from '../gameplay/roadGraph.js';
import { TrafficPerception } from '../traffic/TrafficPerception.js';
import { VEHICLE_CATEGORIES } from '../traffic/TrafficSpawnConfig.js';
import { RESPONSE_LIFECYCLE as LC } from './PursuitLifecycle.js';
import { RESPONSE_CONFIG } from './ResponseBudget.js';

/**
 * MilitarySpawnManager — military ground response vehicles (Phase 4).
 * Separate registry category ('military'), never part of civilian
 * traffic. Driving reuses TrafficVehicle route navigation (same A*
 * corner-flagged routes as police): drive at the player's area, then
 * disengage and leave the active area when the wanted level clears.
 */
const HEADING_ANGLES = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const HEADING_VEC = [
  { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
];

export class MilitarySpawnManager {
  constructor(world, graph, population, registry, cfg = RESPONSE_CONFIG) {
    this.world = world;
    this.graph = graph;
    this.population = population;
    this.registry = registry;
    this.cfg = cfg;
    this.perception = new TrafficPerception(world);
    this._age = new Map();
    this._replan = new Map();
    this._disengaged = new Set();
    this.lastSpawnPos = null;
    this.stats = { spawned: 0, recycled: 0 };
  }

  get vehicles() {
    return this.registry.vehiclesByGroup('militaryGround');
  }

  _buildRoute(veh, goalTile) {
    const world = this.world;
    const vt = veh.tileAtPixel(world);
    const path = this.graph.findPath({ x: vt.tx, y: vt.ty }, goalTile);
    if (!path || path.length < 2) return false;
    const points = [];
    let prevDir = headingBetween(path[0], path[1]);
    for (let i = 1; i < path.length; i++) {
      const dir = i < path.length - 1 ? headingBetween(path[i], path[i + 1]) : prevDir;
      const isTurn = dir !== prevDir;
      const isLast = i === path.length - 1;
      if (i > 0) {
        const p = veh.laneWaypoint(world, path[i].x, path[i].y, isLast ? prevDir : dir);
        if (Math.hypot(p.x - veh.x, p.y - veh.y) > 18) {
          points.push(isTurn && !isLast ? { x: p.x, y: p.y, corner: true } : p);
        }
      }
      prevDir = dir;
    }
    if (!points.length) return false;
    veh.setRoute(points);
    veh.headingIndex = headingBetween(path[0], path[1]);
    return true;
  }

  /** Attempt one military ground spawn near (but safely away from) the player. */
  trySpawn(player, simTime = 0) {
    const world = this.world;
    const ts = world.tileSize;
    const cfg = this.cfg.militaryGround;
    const type = GROUND_TYPES.truck_olive;
    for (let attempt = 0; attempt < 40; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = cfg.spawnMinDistPx + Math.random() * (cfg.spawnMaxDistPx - cfg.spawnMinDistPx);
      const px = player.x + Math.cos(ang) * dist;
      const py = player.y + Math.sin(ang) * dist;
      const tile = this.graph.snapToRoad(Math.floor(px / ts), Math.floor(py / ts), 18);
      if (!tile) continue;
      const spotX = (tile.x + 0.5) * ts;
      const spotY = (tile.y + 0.5) * ts;
      if (Math.hypot(spotX - player.x, spotY - player.y) < cfg.minPlayerDistPx) continue;
      const valid = [];
      for (let hi = 0; hi < 4; hi++) {
        const v = HEADING_VEC[hi];
        if (this.graph.isRoad(tile.x + v.x, tile.y + v.y) && this.graph.isRoad(tile.x + v.x * 2, tile.y + v.y * 2)) {
          valid.push(hi);
        }
      }
      if (!valid.length) continue;
      const headingIndex = valid[Math.floor(Math.random() * valid.length)];
      // Never stacked on another response vehicle / same segment.
      let crowded = false;
      for (const o of this.vehicles) {
        if (Math.hypot(o.x - spotX, o.y - spotY) < 120) { crowded = true; break; }
      }
      if (crowded) continue;
      const vehicle = new TrafficVehicle(world, {
        x: spotX,
        y: spotY,
        angle: HEADING_ANGLES[headingIndex],
        speed: 110,
        maxSpeed: type.maxSpeed,
        headingIndex,
        targetSpeed: 170,
        type,
      });
      vehicle.isMilitary = true;
      const lanePt = vehicle.laneWaypoint(world, tile.x, tile.y, headingIndex);
      vehicle.x = lanePt.x;
      vehicle.y = lanePt.y;
      vehicle._initTargetTile(world);
      this.registry.register(vehicle, {
        kind: 'militaryGround',
        category: VEHICLE_CATEGORIES.MILITARY,
        group: 'militaryGround',
        role: 'ground',
        lifecycle: LC.SPAWNING,
        simTime,
      });
      this._buildRoute(vehicle, { x: Math.floor(player.x / ts), y: Math.floor(player.y / ts) });
      this.registry.setLifecycle(vehicle, LC.ACTIVE, simTime);
      this.lastSpawnPos = { x: vehicle.x, y: vehicle.y };
      this.stats.spawned++;
      return vehicle;
    }
    return null;
  }

  update(dt, player, wantedLevel, others = [], simTime = 0) {
    const ts = this.world.tileSize;
    for (const rec of [...this.registry.records()]) {
      if (rec.group !== 'militaryGround') continue;
      const v = rec.vehicle;
      const age = (this._age.get(v) || 0) + dt;
      this._age.set(v, age);
      const distP = Math.hypot(v.x - player.x, v.y - player.y);

      if (wantedLevel <= 0) {
        if (rec.lifecycle !== LC.DISENGAGING && rec.lifecycle !== LC.RETURNING) {
          this.registry.setLifecycle(v, LC.DISENGAGING, simTime);
          v.clearRoute();
          this._disengaged.add(v);
        }
        if ((distP > 750 && age > 12) || age > 70) {
          this.registry.unregister(v);
          this._age.delete(v);
          this._replan.delete(v);
          this._disengaged.delete(v);
          this.stats.recycled++;
          continue;
        }
      } else {
        let timer = (this._replan.get(v) || 0) - dt;
        if (timer <= 0 || v.route.length === 0) {
          if (this._buildRoute(v, { x: Math.floor(player.x / ts), y: Math.floor(player.y / ts) })) {
            this.registry.setLifecycle(v, LC.PURSUING, simTime);
          }
          timer = 1.2;
        }
        this._replan.set(v, timer);
      }

      for (const o of others) {
        if (o !== v && Math.hypot(o.x - v.x, o.y - v.y) < 90) v.avoidOppositeDirection(o);
      }
      // Bugfix: detonated military vehicles are wrecks — police/civilian
      // managers already guard this, the military path did not, so blown
      // military cars kept driving.
      if ((v.damage || 0) >= 100) { v.speed = 0; v.throttle = 0; v.brake = 1; continue; }
      const leader = this.perception.computeLeader(v, others, player);
      v.update(dt, this.world, leader.leaderSpeed);
    }
  }
}
