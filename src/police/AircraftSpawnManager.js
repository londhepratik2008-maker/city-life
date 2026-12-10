import { AirVehicle } from '../traffic/airVehicle.js';
import { AIR_TYPES } from '../traffic/vehicleCatalog.js';
import { VEHICLE_CATEGORIES } from '../traffic/TrafficSpawnConfig.js';
import { RESPONSE_LIFECYCLE as LC } from './PursuitLifecycle.js';
import { RESPONSE_CONFIG } from './ResponseBudget.js';

/**
 * AircraftSpawnManager — police/military response helicopters (Phase 4).
 * Separate from ambient air traffic and from all road traffic: aircraft
 * follow the player on a slow orbit at altitude, then leave the area
 * (RETURNING) when the pursuit ends instead of vanishing.
 */
const KIND_TO_AIR_TYPE = { policeHeli: 'heli_military', militaryHeli: 'heli_olive' };

export class AircraftSpawnManager {
  constructor(world, population, registry, cfg = RESPONSE_CONFIG) {
    this.world = world;
    this.population = population;
    this.registry = registry;
    this.cfg = cfg;
    this._info = new Map(); // vehicle -> {kind, orbitPhase, age, disengageTimer, exitPoint}
    this.lastSpawnPos = null;
    this.stats = { spawned: 0, recycled: 0 };
  }

  get vehicles() {
    return this.registry.records()
      .filter((r) => r.group === 'policeHeli' || r.group === 'militaryHeli')
      .map((r) => r.vehicle);
  }

  trySpawn(kind, player, simTime = 0) {
    const world = this.world;
    const ts = world.tileSize;
    const type = AIR_TYPES[KIND_TO_AIR_TYPE[kind]];
    if (!type) return null;
    const cfg = this.cfg.aircraft;
    const ang = Math.random() * Math.PI * 2;
    const dist = cfg.spawnMinDistPx + Math.random() * (cfg.spawnMaxDistPx - cfg.spawnMinDistPx);
    const margin = ts * 6;
    const x = Math.max(margin, Math.min(world.width * ts - margin, player.x + Math.cos(ang) * dist));
    const y = Math.max(margin, Math.min(world.height * ts - margin, player.y + Math.sin(ang) * dist));
    if (Math.hypot(x - player.x, y - player.y) < 420) return null; // never pop in close
    const altitude = (type.altMin + type.altMax) / 2;
    const vehicle = new AirVehicle(world, {
      x,
      y,
      angle: Math.atan2(player.x - x, -(player.y - y)),
      altitude,
      type,
      speed: type.maxSpeed * 0.7,
      pinnedWaypoint: true,
      waypoint: { x: player.x, y: player.y },
    });
    const category = kind === 'policeHeli' ? VEHICLE_CATEGORIES.POLICE : VEHICLE_CATEGORIES.MILITARY;
    this.registry.register(vehicle, {
      kind,
      category,
      group: kind,
      role: 'air',
      lifecycle: LC.SPAWNING,
      simTime,
    });
    this.registry.setLifecycle(vehicle, LC.ACTIVE, simTime);
    this._info.set(vehicle, {
      kind,
      orbitPhase: Math.random() * Math.PI * 2,
      age: 0,
      disengageTimer: 0,
      exitPoint: null,
    });
    this.lastSpawnPos = { x, y };
    this.stats.spawned++;
    return vehicle;
  }

  _followPoint(player, info) {
    const ts = this.world.tileSize;
    const w = this.world.width * ts;
    const h = this.world.height * ts;
    const radius = info.kind === 'policeHeli'
      ? this.cfg.aircraft.orbitRadiusPoliceHeli
      : this.cfg.aircraft.orbitRadiusMilitaryHeli;
    const margin = ts * 4;
    return {
      x: Math.max(margin, Math.min(w - margin, player.x + Math.cos(info.orbitPhase) * radius)),
      y: Math.max(margin, Math.min(h - margin, player.y + Math.sin(info.orbitPhase) * radius)),
    };
  }

  _exitPoint(vehicle, player) {
    const ts = this.world.tileSize;
    const w = this.world.width * ts;
    const h = this.world.height * ts;
    const m = ts * 2;
    const candidates = [
      { x: m, y: vehicle.y },
      { x: w - m, y: vehicle.y },
      { x: vehicle.x, y: m },
      { x: vehicle.x, y: h - m },
    ];
    // Farthest edge from the player: leave the active area decisively.
    let best = candidates[0];
    let bestD = -1;
    for (const c of candidates) {
      const d = Math.hypot(c.x - player.x, c.y - player.y);
      if (d > bestD) { bestD = d; best = c; }
    }
    return best;
  }

  update(dt, player, wantedLevel, simTime = 0) {
    const ts = this.world.tileSize;
    for (const rec of [...this.registry.records()]) {
      if (rec.group !== 'policeHeli' && rec.group !== 'militaryHeli') continue;
      const v = rec.vehicle;
      const info = this._info.get(v);
      if (!info) continue;
      info.age += dt;
      info.orbitPhase += dt * 0.12;
      const distP = Math.hypot(v.x - player.x, v.y - player.y);

      if (wantedLevel > 0) {
        if (rec.lifecycle === LC.ACTIVE || rec.lifecycle === LC.DISENGAGING || rec.lifecycle === LC.RETURNING) {
          this.registry.setLifecycle(v, LC.PURSUING, simTime);
        }
        info.disengageTimer = 0;
        v.waypoint = this._followPoint(player, info);
      } else {
        if (rec.lifecycle !== LC.DISENGAGING && rec.lifecycle !== LC.RETURNING) {
          this.registry.setLifecycle(v, LC.DISENGAGING, simTime);
        }
        info.disengageTimer += dt;
        if (info.disengageTimer > 2.5 && rec.lifecycle !== LC.RETURNING) {
          this.registry.setLifecycle(v, LC.RETURNING, simTime);
          info.exitPoint = this._exitPoint(v, player);
        }
        v.waypoint = rec.lifecycle === LC.RETURNING && info.exitPoint
          ? info.exitPoint
          : this._followPoint(player, info);
        const atExit = info.exitPoint && Math.hypot(v.x - info.exitPoint.x, v.y - info.exitPoint.y) < ts * 5;
        if (rec.lifecycle === LC.RETURNING && (atExit || distP > this.cfg.aircraft.exitDistPx || info.age > 90)) {
          this.registry.unregister(v);
          this._info.delete(v);
          this.stats.recycled++;
          continue;
        }
      }
      v.update(dt, this.world);
    }
  }
}
