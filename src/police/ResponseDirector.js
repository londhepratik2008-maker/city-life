import { VehiclePopulationManager } from '../traffic/VehiclePopulationManager.js';
import { ResponseBudget, RESPONSE_CONFIG } from './ResponseBudget.js';
import { ResponseVehicleRegistry } from './ResponseVehicleRegistry.js';
import { PoliceSpawnManager } from './PoliceSpawnManager.js';
import { MilitarySpawnManager } from './MilitarySpawnManager.js';
import { AircraftSpawnManager } from './AircraftSpawnManager.js';

/**
 * ResponseDirector — central controller for the emergency response layer.
 *
 * Sits above PoliceManager (ground pursuit driving, unchanged): the
 * director gates every police spawn through budget+weights, and owns
 * military ground + response helicopter spawning/lifecycles through
 * their own managers. Nothing spawns on a bare timer: budget slots,
 * eligibility, special conditions, probability rolls and per-kind
 * cooldowns must all pass first, and existing active units are counted
 * before anything new is requested.
 */
export class ResponseDirector {
  constructor(world, opts = {}) {
    this.world = world;
    this.cfg = opts.cfg || RESPONSE_CONFIG;
    this.wantedResponse = opts.wantedResponse;
    this.policeManager = opts.policeManager;
    this.population = opts.population || new VehiclePopulationManager();
    this.budget = opts.budget || new ResponseBudget(this.cfg);
    this.registry = opts.registry || new ResponseVehicleRegistry(this.population);
    this.policeSpawn = opts.policeSpawn || new PoliceSpawnManager(this.registry, this.budget);
    this.militarySpawn = opts.militarySpawn || new MilitarySpawnManager(
      world,
      this.policeManager?.graph,
      this.population,
      this.registry,
      this.cfg,
    );
    this.aircraftSpawn = opts.aircraftSpawn || new AircraftSpawnManager(world, this.population, this.registry, this.cfg);

    this.simTime = 0;
    this._globalCooldown = 0;
    this._timers = {
      policeHeli: this.cfg.cooldowns.policeHeli * 0.5,
      militaryGround: 5,
      militaryHeli: this.cfg.cooldowns.militaryHeli * 0.5,
    };
    this.spawnEvents = []; // {kind, t, x, y, distToPlayer} — diagnostics/tests
    this.lastSnapshot = null;

    if (this.policeManager) {
      this.policeManager.spawnGateFn = (info) => this.gatePolice(info);
    }
  }

  /** Gate consulted by PoliceManager before each ground-police spawn. */
  gatePolice(info) {
    return this.policeSpawn.gate(info);
  }

  get militaryGroundVehicles() {
    return this.militarySpawn.vehicles;
  }

  get responseAircraft() {
    return this.aircraftSpawn.vehicles;
  }

  _recordSpawn(kind, vehicle, player) {
    this.spawnEvents.push({
      kind,
      t: Math.round(this.simTime * 10) / 10,
      x: Math.round(vehicle.x),
      y: Math.round(vehicle.y),
      distToPlayer: Math.round(Math.hypot(vehicle.x - player.x, vehicle.y - player.y)),
    });
    if (this.spawnEvents.length > 500) this.spawnEvents.splice(0, this.spawnEvents.length - 500);
  }

  /**
   * Attempt one director-managed spawn (military ground / helicopters).
   * Returns the vehicle or null. Chance rolls and cooldowns live here.
   */
  _attempt(kind, player, snapshot) {
    // Global simultaneous-request cap: at most one director-managed
    // response spawn per cooldown window, across all kinds.
    if (this._globalCooldown > 0) {
      this._timers[kind] = this.cfg.recheckSeconds;
      return null;
    }
    const level = snapshot.level;
    const counts = this.registry.countsByGroup();
    const verdict = this.budget.canSpawn(kind, level, counts, snapshot);
    if (!verdict.ok) {
      this._timers[kind] = this.cfg.recheckSeconds;
      return null;
    }
    if (Math.random() > this.budget.spawnChance(kind, level)) {
      this._timers[kind] = this.cfg.recheckSeconds;
      return null;
    }
    let vehicle = null;
    if (kind === 'militaryGround') vehicle = this.militarySpawn.trySpawn(player, this.simTime);
    else vehicle = this.aircraftSpawn.trySpawn(kind, player, this.simTime);
    if (vehicle) {
      this._timers[kind] = (this.cfg.cooldowns[kind] || 10) * (0.8 + Math.random() * 0.4);
      this._globalCooldown = 2.0;
      this._recordSpawn(kind, vehicle, player);
    } else {
      this._timers[kind] = this.cfg.recheckSeconds;
    }
    return vehicle;
  }

  update(dt, ctx = {}) {
    const player = ctx.player;
    if (!player) return;
    this.simTime += dt || 0;
    if (this._globalCooldown > 0) this._globalCooldown -= dt;
    if (this.wantedResponse) this.wantedResponse.update(dt);
    const snapshot = this.wantedResponse ? this.wantedResponse.getSnapshot() : { level: 0, heatFraction: 0, timeAtLevel: 0 };
    this.lastSnapshot = snapshot;
    const level = snapshot.level;

    // Sync ground-police lifecycles from the existing PoliceManager.
    if (this.policeManager) this.registry.syncPolice(this.policeManager.records, this.simTime);

    // Cooldown-gated attempts for director-managed kinds.
    for (const kind of ['militaryGround', 'policeHeli', 'militaryHeli']) {
      this._timers[kind] -= dt;
      if (this._timers[kind] <= 0) this._attempt(kind, player, snapshot);
    }

    const others = ctx.groundVehicles || [
      ...(ctx.civilianVehicles || []),
      ...(this.policeManager ? this.policeManager.vehicles : []),
    ];
    this.militarySpawn.update(dt, player, level, others, this.simTime);
    this.aircraftSpawn.update(dt, player, level, this.simTime);
  }

  getDebugStats() {
    const snap = this.lastSnapshot || { level: 0, heat: 0, timeAtLevel: 0, heatFraction: 0 };
    return {
      level: snap.level,
      heat: Math.round(snap.heat * 10) / 10,
      timeAtLevel: Math.round(snap.timeAtLevel * 10) / 10,
      heatFraction: Math.round((snap.heatFraction || 0) * 100) / 100,
      budget: this.budget.budgetFor(snap.level),
      counts: this.registry.counts(),
      timers: { ...this._timers },
      spawnEvents: this.spawnEvents.length,
      militarySpawned: this.militarySpawn.stats.spawned,
      aircraftSpawned: this.aircraftSpawn.stats.spawned,
    };
  }
}
