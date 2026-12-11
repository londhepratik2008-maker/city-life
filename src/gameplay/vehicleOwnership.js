import { GROUND_TYPES } from '../traffic/vehicleCatalog.js';
import { DEALER_MODELS } from './locations.js';
import { plateFor } from '../player/interactions.js';

/**
 * VehicleOwnershipManager (Phase 10) — the owned-vehicle registry.
 *
 * One record per owned vehicle, referencing catalogue definitions by
 * typeId (never duplicating them): { id, typeId, label, plate, vin,
 * kind:'own'|'traffic', damage, fuel, customColor,
 * upgrades:{engine,tires,nitro}, odometer, active }.
 *
 * Supersedes the Phase 8 VehicleStorage (kept as a compatibility alias
 * re-exporting this class): legacy records with flat engineLevel /
 * tireLevel fields migrate into `upgrades` on load.
 *
 * Live TrafficVehicles are spawned from records by Game; PlayerCar
 * mirrors the active record's setup while driving (applyToPlayerCar)
 * and writes it back on exit (captureFromPlayerCar).
 */

const clampLevel = (n) => Math.max(0, Math.min(3, Math.floor(Number(n) || 0)));
const clamp100 = (n) => Math.max(0, Math.min(100, Number(n) || 0));

export function isKnownTypeId(typeId) {
  return typeId === 'player_car' || !!GROUND_TYPES[typeId];
}

function normalizeRecord(rec, fallbackId) {
  if (!rec || !isKnownTypeId(rec.typeId)) return null;
  const kind = rec.kind === 'own' || rec.typeId === 'player_car' ? 'own' : 'traffic';
  const out = {
    id: Number.isFinite(rec.id) ? rec.id : fallbackId,
    typeId: rec.typeId,
    label: rec.label || (kind === 'own' ? 'Your Car' : (GROUND_TYPES[rec.typeId]?.label || rec.typeId)),
    plate: rec.plate || plateFor((rec.id || fallbackId) * 7919),
    kind,
    damage: clamp100(rec.damage),
    fuel: clamp100(rec.fuel ?? 100),
    customColor: typeof rec.customColor === 'string' ? rec.customColor : null,
    upgrades: {
      engine: clampLevel(rec.upgrades?.engine ?? rec.engineLevel),
      tires: clampLevel(rec.upgrades?.tires ?? rec.tireLevel),
      nitro: clampLevel(rec.upgrades?.nitro ?? rec.nitroLevel),
    },
    odometer: Math.max(0, Number(rec.odometer) || 0),
  };
  out.vin = rec.vin || `${out.plate}-${String(out.typeId).replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}`;
  return out;
}

export class VehicleOwnershipManager {
  constructor(records = []) {
    this.records = [];
    this.activeId = null;
    this._nextId = 1;
    this.load(records);
  }

  load(records) {
    const list = Array.isArray(records) ? records : [];
    this.records = [];
    let fallback = 9000;
    for (const raw of list) {
      const rec = normalizeRecord(raw, fallback++);
      if (rec) this.records.push(rec);
    }
    // De-duplicate plates (legacy saves could collide after migration).
    const seenPlates = new Set();
    for (const rec of this.records) {
      if (seenPlates.has(rec.plate)) rec.plate = plateFor(rec.id * 104729 + 13);
      seenPlates.add(rec.plate);
    }
    this._nextId = this.records.reduce((m, r) => Math.max(m, r.id || 0), 0) + 1;
    this.ensureOwnCar();
    const activeRaw = list.find((r) => r && r.active)?.id;
    this.activeId = this.get(activeRaw)?.id ?? this.ownRecord().id;
  }

  ensureOwnCar() {
    let own = this.records.find((r) => r.kind === 'own');
    if (!own) {
      own = normalizeRecord(
        { id: this._nextId++, typeId: 'player_car', label: 'Your Car', plate: 'YOU-001', kind: 'own' },
        this._nextId,
      );
      this.records.unshift(own);
    }
    if (this.activeId == null) this.activeId = own.id;
    return own;
  }

  ownRecord() { return this.records.find((r) => r.kind === 'own') || this.ensureOwnCar(); }
  active() { return this.get(this.activeId) || this.ownRecord(); }
  setActive(id) {
    const rec = this.get(id);
    if (!rec) return null;
    this.activeId = rec.id;
    return rec;
  }

  add(record) {
    const rec = normalizeRecord({ ...record, id: this._nextId++ }, this._nextId);
    if (!rec) return null;
    if (!rec.plate) rec.plate = plateFor(rec.id * 7919);
    // Keep plates unique across the collection.
    if (this.records.some((r) => r.plate === rec.plate)) rec.plate = plateFor(rec.id * 104729 + 13);
    this.records.push(rec);
    return rec;
  }

  get(id) { return this.records.find((r) => r.id === id) || null; }
  remove(id) {
    const i = this.records.findIndex((r) => r.id === id);
    if (i < 0) return null;
    const [rec] = this.records.splice(i, 1);
    if (this.activeId === rec.id) this.activeId = this.ownRecord().id;
    return rec;
  }
  clear() { this.records = []; this.ensureOwnCar(); }
  get count() { return this.records.length; }

  /** Push a record's setup onto the PlayerCar body (driving this vehicle). */
  applyToPlayerCar(rec, car) {
    if (!rec || !car) return;
    car.engineLevel = rec.upgrades.engine;
    car.tireLevel = rec.upgrades.tires;
    car.nitroLevel = rec.upgrades.nitro;
    car.customColor = rec.customColor;
    car.fuel = rec.fuel;
    car.applyUpgrades?.();
  }

  /** Write the PlayerCar body's current setup back into its record. */
  captureFromPlayerCar(rec, car, damage, odometerDelta = 0) {
    if (!rec || !car) return;
    rec.upgrades = {
      engine: clampLevel(car.engineLevel),
      tires: clampLevel(car.tireLevel),
      nitro: clampLevel(car.nitroLevel),
    };
    rec.customColor = car.customColor || null;
    rec.fuel = clamp100(car.fuel ?? rec.fuel);
    rec.damage = clamp100(damage ?? rec.damage);
    rec.odometer = Math.max(0, (rec.odometer || 0) + Math.max(0, odometerDelta || 0));
  }

  /** Sell value by model base price discounted by damage sustained. */
  sellPrice(rec) {
    if (!rec || rec.kind === 'own') return 0;
    const model = DEALER_MODELS.find((m) => m.typeId === rec.typeId);
    const base = model ? model.price : 400;
    const discount = Math.max(0.2, 1 - (rec.damage || 0) / 160);
    return Math.round(base * discount / 5) * 5;
  }

  serialize() {
    return this.records.map((r) => ({ ...r, upgrades: { ...r.upgrades }, active: r.id === this.activeId }));
  }
}

/** Backwards-compatible alias: Phase 8 storage call sites keep working. */
export { VehicleOwnershipManager as VehicleStorage };
