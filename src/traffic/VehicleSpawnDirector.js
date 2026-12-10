import { pickGroundType, GROUND_TYPES } from './vehicleCatalog.js';
import {
  TRAFFIC_SPAWN_CONFIG,
  VEHICLE_CATEGORIES,
  LIFECYCLE,
  REJECT,
} from './TrafficSpawnConfig.js';
import { VehiclePopulationManager } from './VehiclePopulationManager.js';
import { VehicleSpawnManager } from './VehicleSpawnManager.js';
import { SpawnPointManager } from './SpawnPointManager.js';
import { SpawnValidator } from './SpawnValidator.js';
import { VehicleCleanupManager } from './VehicleCleanupManager.js';
import { DistrictDensityManager } from './DistrictDensityManager.js';

/**
 * VehicleSpawnDirector — controls the complete civilian vehicle population.
 *
 * Owns the spawn pipeline (below-target checks, deficit-scaled timing with
 * random variation, candidate generation ahead-biased around the player,
 * validation, pooling) and delegates end-of-life recycling to
 * VehicleCleanupManager. Individual vehicles never create vehicles.
 *
 * Lifecycle per spawn: REGISTERED -> ELIGIBLE -> SPAWN_REQUESTED ->
 * VALIDATION -> ACTIVE (-> DISTANT -> RECYCLED via cleanup).
 *
 * ctx for update/attempt: { player, camera, wantedLevel }
 */
export class VehicleSpawnDirector {
  constructor(world, opts = {}) {
    this.world = world;
    this.cfg = opts.cfg || TRAFFIC_SPAWN_CONFIG;
    this.population = opts.population || new VehiclePopulationManager();
    this.spawnManager = opts.spawnManager || new VehicleSpawnManager(world);
    this.points = opts.points || new SpawnPointManager(world, this.cfg);
    this.validator = opts.validator || new SpawnValidator(world, this.cfg);
    this.districts = opts.districts || new DistrictDensityManager(world, this.cfg);
    this.cleanupManager =
      opts.cleanupManager || new VehicleCleanupManager(this.population, this.spawnManager, this.points, this.cfg);
    this.capProvider = opts.capProvider || null; // () => soft-cap override (tests/debug)
    this.conditionProvider = opts.conditionProvider || null; // () => traffic condition string
    this.timeProvider = opts.timeProvider || null; // () => TimeOfDayManager
    this.onSpawn = opts.onSpawn || null;
    this.onRecycle = opts.onRecycle || null;

    this._spawnTimer = 0;
    this._seeded = false;
    this._target = 0;
    this._factor = this.cfg.districtDensity.default ?? 0.25;
    this._lastCtx = {};
    this._lastRadii = null;
    this._simTime = 0;
    this._lastSpawnAt = null;
    this._spawnIntervals = [];
    this.stats = { attempts: 0, rejected: 0, spawned: 0, reasons: {}, waitingRetries: 0 };
  }

  civilianCount() {
    return this.population.count(VEHICLE_CATEGORIES.CIVILIAN);
  }

  civilians() {
    return this.population.vehicles(VEHICLE_CATEGORIES.CIVILIAN);
  }

  _softCap() {
    const fromProvider = this.capProvider ? this.capProvider() : null;
    const cap = Number.isFinite(fromProvider) && fromProvider > 0 ? fromProvider : this.cfg.softCap;
    return Math.min(cap, this.cfg.absoluteCap);
  }

  /** Current civilian target after district/wanted scaling (debug/tests). */
  targetFor(ctx = {}) {
    this._factor = this.districts.currentFactor(ctx.player, ctx.camera, ctx.wantedLevel || 0);
    this._target = Math.max(0, Math.min(this.cfg.absoluteCap, Math.round(this._softCap() * this._factor)));
    return this._target;
  }

  /**
   * One spawn request: reserve a pooled vehicle, walk candidates through
   * validation, place it or return it to the pool. Never force-spawns.
   */
  attemptSpawn(ctx = {}) {
    const cfg = this.cfg;
    if (this.civilianCount() >= cfg.absoluteCap) return false;
    const merged = { ...this._lastCtx, ...ctx };
    if (!merged.radii) merged.radii = this.points.radiiFor(merged.camera, merged.player);
    let type = pickGroundType();
    if (!type) return false;
    // Night bias (Phase 5 §4): late-night traffic skews to taxis.
    const clock = this.timeProvider ? this.timeProvider() : null;
    if (clock && clock.isNight() && Math.random() < 0.35 && GROUND_TYPES.taxi_yellow) {
      type = GROUND_TYPES.taxi_yellow;
    }

    const vehicle = this.spawnManager.reserve();
    this.population.register(vehicle, { category: VEHICLE_CATEGORIES.CIVILIAN, state: LIFECYCLE.REGISTERED });
    this.population.setState(vehicle, LIFECYCLE.ELIGIBLE);
    this.population.setState(vehicle, LIFECYCLE.SPAWN_REQUESTED);

    const cruise = Math.round(type.maxSpeed * (0.6 + Math.random() * 0.35));
    const others = this.population
      .vehicles(VEHICLE_CATEGORIES.CIVILIAN)
      .filter((v) => v !== vehicle);

    for (let i = 0; i < cfg.candidateAttempts; i++) {
      const candidate = this.points.nextCandidate(merged);
      this.stats.attempts++;
      if (!candidate) {
        this._reject(REJECT.NO_ROAD);
        continue;
      }
      this.population.setState(vehicle, LIFECYCLE.VALIDATION);
      const res = this.validator.validate(candidate, {
        type,
        vehicles: others,
        player: merged.player,
        camera: merged.camera,
        spawnRadiusPx: merged.radii.spawnR,
      });
      if (res.ok) {
        this.spawnManager.place(vehicle, res.spot, type, cruise);
        this.population.setState(vehicle, LIFECYCLE.ACTIVE);
        this.stats.spawned++;
        this.stats.waitingRetries = 0;
        if (this._seeded && this._lastSpawnAt !== null) {
          this._spawnIntervals.push(this._simTime - this._lastSpawnAt);
          if (this._spawnIntervals.length > 24) this._spawnIntervals.shift();
        }
        if (this._seeded) this._lastSpawnAt = this._simTime;
        this._lastSpot = res.spot;
        if (this.onSpawn) this.onSpawn(vehicle, res.spot);
        return true;
      }
      this.population.setState(vehicle, LIFECYCLE.SPAWN_REQUESTED);
      this._reject(res.reason);
    }

    // No safe spot this request: back to the pool, retry next tick.
    this.stats.waitingRetries++;
    this.population.unregister(vehicle);
    this.spawnManager.release(vehicle);
    return false;
  }

  _reject(reason) {
    this.stats.rejected++;
    this.stats.reasons[reason] = (this.stats.reasons[reason] || 0) + 1;
  }

  _nextInterval() {
    const cfg = this.cfg;
    const base = cfg.spawnIntervalMin + Math.random() * (cfg.spawnIntervalMax - cfg.spawnIntervalMin);
    const pop = this.civilianCount();
    const deficit = this._target > 0 ? Math.max(0, Math.min(1, (this._target - pop) / this._target)) : 0;
    // Far below target: spawn briskly. Near target: full 2–5s cadence.
    return base * (1 - deficit * 0.7);
  }

  update(dt, ctx = {}) {
    this._lastCtx = { ...this._lastCtx, ...ctx };
    const merged = this._lastCtx;
    const radii = this.points.radiiFor(merged.camera, merged.player);
    this._lastRadii = radii;
    merged.radii = radii;
    this.targetFor(merged);

    // Initial seeding: fill the nearby band once loading finishes so the
    // city is alive immediately (all spawns still fully validated).
    if (!this._seeded && (merged.camera || merged.player)) {
      const seedTarget = Math.min(this._target, this.cfg.nearbyMax);
      let tries = 0;
      while (this.civilianCount() < seedTarget && tries++ < 56) {
        if (!this.attemptSpawn(merged)) break;
      }
      this._seeded = true;
    }

    this._simTime += dt;
    // Population-driven spawn timing (not a blind fixed timer).
    // Congested roads take no new spawns until flow resumes (Phase 5 §3).
    const congested = this.conditionProvider && this.conditionProvider() === 'congested';
    if (congested) {
      this._spawnTimer = Math.max(this._spawnTimer, 0.5);
    } else if (this.civilianCount() < this._target) {
      this._spawnTimer -= dt;
      if (this._spawnTimer <= 0) {
        this.attemptSpawn(merged);
        this._spawnTimer = this._nextInterval();
      }
    } else {
      this._spawnTimer = Math.min(this._spawnTimer, 1); // recheck soon after a cull
    }

    // Lifecycle ends: DISTANT marking + recycling beyond the cleanup radius.
    this.cleanupManager.cleanup({
      camera: merged.camera,
      radii,
      onRecycle: this.onRecycle,
    });

    return this.civilians();
  }

  /** Debug snapshot (development overlay / tests). */
  getDebugStats() {
    const radii = this._lastRadii;
    const camera = this._lastCtx.camera;
    let visible = 0;
    let nearby = 0;
    if (radii) {
      for (const v of this.civilians()) {
        if (this.points.isVisible(v.x, v.y, camera, 0)) visible++;
        if (Math.hypot(v.x - radii.centreX, v.y - radii.centreY) <= radii.activeR) nearby++;
      }
    }
    return {
      spawnRadiusPx: radii ? Math.round(radii.spawnR) : 0,
      activeRadiusPx: radii ? Math.round(radii.activeR) : 0,
      cleanupRadiusPx: radii ? Math.round(radii.cleanupR) : 0,
      viewW: radii ? Math.round(radii.viewW) : 0,
      target: this._target,
      factor: Math.round(this._factor * 100) / 100,
      district: this.districts.debug(),
      population: this.population.counts(),
      pooled: this.spawnManager.poolSize,
      visible,
      nearby,
      attempts: this.stats.attempts,
      rejected: this.stats.rejected,
      reasons: { ...this.stats.reasons },
      spawned: this.stats.spawned,
      recycled: this.cleanupManager.stats.recycled,
      poolStats: { ...this.spawnManager.stats },
      seeded: this._seeded,
      waitingRetries: this.stats.waitingRetries,
      avgSpawnIntervalSeconds: this._spawnIntervals.length
        ? Math.round((this._spawnIntervals.reduce((a, b) => a + b, 0) / this._spawnIntervals.length) * 10) / 10
        : 0,
      condition: this.conditionProvider ? this.conditionProvider() : null,
      simMinutes: Math.round((this._simTime / 60) * 10) / 10,
    };
  }
}
