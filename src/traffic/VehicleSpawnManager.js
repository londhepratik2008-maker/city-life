import { TrafficVehicle } from './trafficVehicle.js';

/**
 * VehicleSpawnManager — object pool for civilian TrafficVehicles.
 *
 * Lifecycle with the pool: a vehicle is `reserve()`d (REGISTERED in the
 * population registry), validated by the director, then `place()`d at the
 * approved spot (ACTIVE). Rejected reservations and recycled vehicles go
 * back to the pool and are fully reset on reuse (TrafficVehicle.resetForSpawn).
 * Pool size is bounded by the population cap in practice.
 */
export class VehicleSpawnManager {
  constructor(world) {
    this.world = world;
    this._pool = [];
    this.stats = { created: 0, reused: 0, acquired: 0, released: 0 };
  }

  get poolSize() {
    return this._pool.length;
  }

  /** Take a vehicle off the pool (or create one), not yet placed. */
  reserve() {
    const vehicle = this._pool.pop();
    if (vehicle) {
      this.stats.reused++;
      return vehicle;
    }
    this.stats.created++;
    return new TrafficVehicle(this.world, { x: 0, y: 0 });
  }

  /** Place a reserved vehicle at a validated spot. */
  place(vehicle, spot, type, speed) {
    this.stats.acquired++;
    vehicle.resetForSpawn(this.world, {
      x: spot.x,
      y: spot.y,
      angle: spot.angle,
      headingIndex: spot.headingIndex,
      speed,
      type,
    });
    return vehicle;
  }

  /** Acquire + place in one step (tests/direct callers). */
  acquire(spot, type, speed) {
    return this.place(this.reserve(), spot, type, speed);
  }

  /** Return a vehicle to the pool (RECYCLED end of the lifecycle). */
  release(vehicle) {
    if (!vehicle) return;
    this.stats.released++;
    if (!this._pool.includes(vehicle)) this._pool.push(vehicle);
  }

  clearPool() {
    this._pool.length = 0;
  }
}
