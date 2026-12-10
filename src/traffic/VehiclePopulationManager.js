import { VEHICLE_CATEGORIES, LIFECYCLE } from './TrafficSpawnConfig.js';

/**
 * VehiclePopulationManager — the single registry of every live vehicle in
 * the world, grouped by category with separate counters.
 *
 * Categories: civilian traffic, police, military, aircraft and
 * mission-critical vehicles. Mission-critical and pursuit (police)
 * vehicles are registered `protected` and are never eligible for ordinary
 * traffic cleanup (VehicleCleanupManager refuses protected records).
 *
 * Pooled (RECYCLED) vehicles leave the registry and sit in the spawn
 * manager's pool — the pool is the REGISTERED end of the lifecycle.
 */
export class VehiclePopulationManager {
  constructor() {
    /** vehicle object -> { vehicle, category, state, protected } */
    this._records = new Map();
  }

  register(vehicle, { category = VEHICLE_CATEGORIES.CIVILIAN, protected: isProtected = false, state = LIFECYCLE.ACTIVE } = {}) {
    if (!vehicle) return null;
    let rec = this._records.get(vehicle);
    if (!rec) {
      rec = { vehicle, category, state, protected: !!isProtected };
      this._records.set(vehicle, rec);
    } else {
      rec.category = category;
      rec.protected = !!isProtected;
      rec.state = state;
    }
    return rec;
  }

  unregister(vehicle) {
    const rec = this._records.get(vehicle);
    if (rec) this._records.delete(vehicle);
    return rec || null;
  }

  get(vehicle) {
    return this._records.get(vehicle) || null;
  }

  has(vehicle) {
    return this._records.has(vehicle);
  }

  setState(vehicle, state) {
    const rec = this._records.get(vehicle);
    if (rec) rec.state = state;
    return rec || null;
  }

  protect(vehicle) {
    const rec = this._records.get(vehicle);
    if (rec) rec.protected = true;
    return rec || null;
  }

  release(vehicle) {
    const rec = this._records.get(vehicle);
    if (rec) rec.protected = false;
    return rec || null;
  }

  isProtected(vehicle) {
    const rec = this._records.get(vehicle);
    return !!(rec && rec.protected);
  }

  /** All records of a category (defaults to civilians). */
  records(category = VEHICLE_CATEGORIES.CIVILIAN) {
    const out = [];
    for (const rec of this._records.values()) {
      if (rec.category === category) out.push(rec);
    }
    return out;
  }

  vehicles(category = VEHICLE_CATEGORIES.CIVILIAN) {
    return this.records(category).map((r) => r.vehicle);
  }

  count(category) {
    if (category === undefined) return this._records.size;
    let n = 0;
    for (const rec of this._records.values()) if (rec.category === category) n++;
    return n;
  }

  /** Snapshot counters for HUD/debug/tests. */
  counts() {
    const byCategory = {
      [VEHICLE_CATEGORIES.CIVILIAN]: 0,
      [VEHICLE_CATEGORIES.POLICE]: 0,
      [VEHICLE_CATEGORIES.MILITARY]: 0,
      [VEHICLE_CATEGORIES.AIRCRAFT]: 0,
      [VEHICLE_CATEGORIES.MISSION_CRITICAL]: 0,
    };
    const byState = {};
    for (const rec of this._records.values()) {
      if (byCategory[rec.category] !== undefined) byCategory[rec.category]++;
      byState[rec.state] = (byState[rec.state] || 0) + 1;
    }
    return { ...byCategory, total: this._records.size, byState };
  }

  clear() {
    this._records.clear();
  }
}
