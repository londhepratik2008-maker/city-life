import { VEHICLE_CATEGORIES } from '../traffic/TrafficSpawnConfig.js';
import {
  RESPONSE_LIFECYCLE as LC,
  canTransition,
  lifecycleForPoliceState,
} from './PursuitLifecycle.js';
import { RESPONSE_KINDS } from './ResponseBudget.js';

/**
 * ResponseVehicleRegistry — every live response vehicle (police ground,
 * police/member helicopters, military ground/air) with its kind, group
 * and pursuit lifecycle state. Mirrors registrations into the shared
 * VehiclePopulationManager as protected vehicles, so civilian cleanup
 * can never recycle an active response unit.
 */
const KIND_BY_TYPE_ID = {};
for (const [kind, def] of Object.entries(RESPONSE_KINDS)) {
  if (def.typeId) KIND_BY_TYPE_ID[def.typeId] = kind;
}

export class ResponseVehicleRegistry {
  constructor(population = null) {
    this.population = population;
    this._records = new Map(); // vehicle -> record
    this.stats = { spawned: 0, recycled: 0 };
  }

  register(vehicle, { kind, category, group, role = 'ground', lifecycle = LC.ACTIVE, simTime = 0 } = {}) {
    if (!vehicle) return null;
    let rec = this._records.get(vehicle);
    if (!rec) {
      const def = RESPONSE_KINDS[kind] || {};
      rec = {
        vehicle,
        kind: kind || KIND_BY_TYPE_ID[vehicle.typeId] || 'policeCruiser',
        category: category || def.category || VEHICLE_CATEGORIES.POLICE,
        group: group || def.group || 'policeGround',
        role,
        lifecycle,
        protected: true,
        spawnedAt: simTime,
        _changedAt: simTime,
      };
      this._records.set(vehicle, rec);
      this.stats.spawned++;
    }
    if (this.population) {
      this.population.register(vehicle, {
        category: rec.category,
        protected: true,
        state: 'active',
      });
    }
    return rec;
  }

  setLifecycle(vehicle, state, simTime = 0) {
    const rec = this._records.get(vehicle);
    if (!rec) return null;
    if (rec.lifecycle === state) return rec;
    if (!canTransition(rec.lifecycle, state)) return rec; // ignore illegal jumps
    rec.lifecycle = state;
    rec._changedAt = simTime;
    return rec;
  }

  unregister(vehicle) {
    const rec = this._records.get(vehicle);
    if (!rec) return null;
    rec.lifecycle = LC.RECYCLED;
    this._records.delete(vehicle);
    this.stats.recycled++;
    if (this.population) this.population.unregister(vehicle);
    return rec;
  }

  get(vehicle) {
    return this._records.get(vehicle) || null;
  }

  has(vehicle) {
    return this._records.has(vehicle);
  }

  records() {
    return [...this._records.values()];
  }

  vehiclesByGroup(group) {
    return this.records().filter((r) => r.group === group).map((r) => r.vehicle);
  }

  /** Active counts per budget group (policeGround/policeHeli/...). */
  countsByGroup() {
    const out = { policeGround: 0, policeHeli: 0, militaryGround: 0, militaryHeli: 0 };
    for (const rec of this._records.values()) {
      if (out[rec.group] !== undefined) out[rec.group]++;
    }
    return out;
  }

  counts() {
    const byKind = {};
    const byLifecycle = {};
    for (const rec of this._records.values()) {
      byKind[rec.kind] = (byKind[rec.kind] || 0) + 1;
      byLifecycle[rec.lifecycle] = (byLifecycle[rec.lifecycle] || 0) + 1;
    }
    return {
      total: this._records.size,
      byGroup: this.countsByGroup(),
      byKind,
      byLifecycle,
      spawned: this.stats.spawned,
      recycled: this.stats.recycled,
    };
  }

  /**
   * Sync ground-police records from PoliceManager's records list:
   * register newcomers, map AI states to lifecycles, drop departed
   * vehicles (their PoliceManager removal already unregistered them
   * from the shared population).
   */
  syncPolice(policeRecords, simTime = 0) {
    const seen = new Set();
    for (const prec of policeRecords || []) {
      const v = prec.vehicle;
      seen.add(v);
      if (!this._records.has(v)) {
        this.register(v, {
          kind: KIND_BY_TYPE_ID[v.typeId] || 'policeCruiser',
          lifecycle: lifecycleForPoliceState(prec.state),
          simTime,
        });
      } else {
        this.setLifecycle(v, lifecycleForPoliceState(prec.state), simTime);
      }
    }
    for (const rec of [...this._records.values()]) {
      if (rec.group !== 'policeGround') continue;
      if (!seen.has(rec.vehicle)) this.unregister(rec.vehicle);
    }
  }
}
