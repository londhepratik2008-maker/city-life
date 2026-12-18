import { CONFIG } from '../core/config.js';
import { AirVehicle } from './airVehicle.js';
import { pickAirType } from './vehicleCatalog.js';
import { VEHICLE_CATEGORIES, LIFECYCLE } from './TrafficSpawnConfig.js';

/**
 * Ambient air traffic (Phase 6). Keeps a small population of helicopters and
 * planes circling over the city around the camera. They are pure ambience:
 * they never collide with road traffic or the player, and are culled once
 * they drift far outside the view.
 */
export class AirTrafficManager {
  constructor(world, opts = {}) {
    this.world = world;
    this.cfg = CONFIG.air;
    this.population = opts.population || null; // shared registry (aircraft counter)
    this.vehicles = [];
    this.spawnTimer = 0;
    this.cameraRef = null;
    this._nextId = 1;
    this.stats = { spawned: 0, culled: 0 };
  }

  _bounds(camera) {
    if (!camera) return null;
    const ts = this.world.tileSize;
    // Recycle aircraft shortly after they leave the frame so the sky above
    // the player stays populated instead of the whole population wandering
    // off across the map.
    const halfW = (camera.width / camera.zoom) * 0.62;
    const halfH = (camera.height / camera.zoom) * 0.62;
    return {
      minX: camera.x - halfW - ts,
      maxX: camera.x + halfW + ts,
      minY: camera.y - halfH - ts,
      maxY: camera.y + halfH + ts,
    };
  }

  _tooClose(x, y) {
    for (const v of this.vehicles) {
      if (Math.hypot(v.x - x, v.y - y) < 150) return true;
    }
    return false;
  }

  _spawn(camera) {
    const world = this.world;
    const ts = world.tileSize;
    const type = pickAirType();
    if (!type) return false;

    const centre = camera
      ? { x: camera.x, y: camera.y }
      : { x: (world.width * ts) / 2, y: (world.height * ts) / 2 };
    // Spawn just beyond the viewport edge so aircraft fly into the skyline
    // instead of popping in on screen (very noticeable at nitro speeds).
    const spreadX = camera ? (camera.width / camera.zoom) * 0.62 : world.width * ts * 0.3;
    const spreadY = camera ? (camera.height / camera.zoom) * 0.62 : world.height * ts * 0.3;

    for (let attempt = 0; attempt < 24; attempt++) {
      const x = centre.x + (Math.random() * 2 - 1) * spreadX;
      const y = centre.y + (Math.random() * 2 - 1) * spreadY;
      if (x < ts * 6 || y < ts * 6 || x > world.width * ts - ts * 6 || y > world.height * ts - ts * 6) continue;
      if (this._tooClose(x, y)) continue;
      const altitude = type.altMin + Math.random() * (type.altMax - type.altMin);
      const angle = Math.random() * Math.PI * 2;
      const vehicle = new AirVehicle(world, {
        id: this._nextId++,
        x,
        y,
        angle,
        altitude,
        type,
        speed: type.maxSpeed * (0.6 + Math.random() * 0.3),
      });
      this.vehicles.push(vehicle);
      if (this.population) {
        this.population.register(vehicle, { category: VEHICLE_CATEGORIES.AIRCRAFT, state: LIFECYCLE.ACTIVE });
      }
      this.stats.spawned++;
      return true;
    }
    return false;
  }

  update(dt, camera) {
    this.cameraRef = camera;
    const cfg = this.cfg;
    if (!cfg.enabled) return this.vehicles;

    this.spawnTimer -= dt;
    if (this.spawnTimer <= 0) {
      // Fill the sky quickly after load, then settle to the steady rate.
      const target = cfg.maxVehicles;
      let toSpawn = 1;
      if (this.vehicles.length < target * 0.5) toSpawn = 3;
      for (let i = 0; i < toSpawn; i++) {
        if (this.vehicles.length >= target) break;
        if (!this._spawn(camera)) break;
      }
      this.spawnTimer = cfg.spawnInterval;
    }

    for (const v of this.vehicles) v.update(dt, this.world);

    if (camera) {
      const b = this._bounds(camera);
      const beforeList = this.vehicles;
      const before = beforeList.length;
      this.vehicles = beforeList.filter(
        (v) => v.x >= b.minX && v.x <= b.maxX && v.y >= b.minY && v.y <= b.maxY,
      );
      this.stats.culled += before - this.vehicles.length;
      if (this.population) {
        for (const v of beforeList) {
          if (!this.vehicles.includes(v)) this.population.unregister(v);
        }
      }
    }
    return this.vehicles;
  }
}
