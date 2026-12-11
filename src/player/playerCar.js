import { CONFIG } from '../core/config.js';
import { VehiclePhysics } from '../physics/vehiclePhysics.js';

/**
 * Player-facing facade over the reusable vehicle physics.
 *
 * Gameplay, rendering, HUD and effects only see this class; the simulation
 * itself lives in VehiclePhysics so it can be reused for traffic in a later
 * phase without dragging player-specific code along.
 */
export class PlayerCar {
  constructor(world) {
    this.world = world;
    this.physics = new VehiclePhysics(
      world,
      CONFIG.physics,
      CONFIG.player,
    );

    // Reused every frame so the effects system does not allocate snapshots.
    this._telemetry = {
      x: 0,
      y: 0,
      angle: 0,
      speed: 0,
      totalSpeed: 0,
      lateralSpeed: 0,
      slipSpeed: 0,
      driftIntensity: 0,
      drifting: false,
      handbrake: false,
      braking: false,
      onHardSurface: true,
      forwardX: 0,
      forwardY: 0,
      rearLeftX: 0,
      rearLeftY: 0,
      rearRightX: 0,
      rearRightY: 0,
    };

    // Phase 8: fuel tank (0..100 units) + garage upgrades. Fuel only
    // drains under PlayerCar control; AI traffic ignores it.
    this.fuel = 100;
    this.wrecked = false; // Phase 16: set when the car detonates at damage 100; cleared by repair/respawn
    this._exploded = false;
    this.engineLevel = 0; // 0..3 garage engine tune (Phase 10: per-vehicle via ownership record)
    this.tireLevel = 0; // 0..3 garage grip tune
    this.nitroLevel = 0; // 0..3 garage nitro tank (+25% capacity per level)
    this.customColor = null; // garage repaint tint (renderer), null = stock paint

    // Nitro meter state (Shift). The physics core only sees a 0..1 boost
    // factor; draining/regen rules live here.
    this._nitroAmount = CONFIG.nitro.capacity;
    this._nitroActive = false;
    this._boostFactor = 0;
    this._nitroRegenTimer = 0;

    this.reset();
  }

  reset() {
    const spawn = this.world.spawn;
    this.physics.reset(spawn.x, spawn.y, spawn.angle);
    // Emergency reserve so a respawn can never strand the player dry.
    if (this.fuel < 5) this.fuel = 15;
    this.wrecked = false;
    this._exploded = false;
    this._nitroAmount = this.nitroCapacity;
    this._nitroActive = false;
    this._boostFactor = 0;
    this._nitroRegenTimer = 0;
    this._syncTelemetry();
  }

  /** Used by respawn and the debug teleport hook. */
  placeAt(x, y, angle = 0) {
    this.physics.placeAt(x, y, angle);
    this._syncTelemetry();
  }

  /** Garage upgrades: re-derive the physics config clone from base + levels. */
  applyUpgrades() {
    const base = CONFIG.physics;
    const e = this.engineLevel || 0;
    const t = this.tireLevel || 0;
    this.physics.cfg = {
      ...base,
      engine: {
        ...base.engine,
        maxSpeed: base.engine.maxSpeed * (1 + 0.1 * e),
        acceleration: base.engine.acceleration * (1 + 0.12 * e),
        boostMaxSpeed: base.engine.boostMaxSpeed * (1 + 0.08 * e),
      },
      grip: { lateral: base.grip.lateral * (1 + 0.18 * t) },
      brakes: { deceleration: base.brakes.deceleration * (1 + 0.12 * t) },
    };
  }

  /** Fuel burn for this frame; returns an input the physics may use. */
  _burnFuel(dt, input) {
    if (this.wrecked || this.fuel <= 0) return { isDown: () => false };
    const throttle = !!(input && typeof input.isDown === 'function' && input.isDown('accelerate'));
    const speed = Math.abs(this.physics.speed || 0);
    const burn = throttle ? 0.22 + (speed / 410) * 0.55 : 0.015;
    this.fuel = Math.max(0, this.fuel - burn * dt);
    return input;
  }

  addFuel(units) {
    const before = this.fuel;
    this.fuel = Math.min(100, this.fuel + Math.max(0, units || 0));
    return this.fuel - before;
  }

  get fuelFraction() { return Math.max(0, Math.min(1, this.fuel / 100)); }
  get outOfFuel() { return this.fuel <= 0; }

  update(dt, input) {
    const cfg = CONFIG.nitro;
    input = this._burnFuel(dt, input);
    const wantBoost = !!(
      input &&
      typeof input.isDown === 'function' &&
      input.isDown('nitro') &&
      input.isDown('accelerate')
    );
    let active = false;
    if (this._nitroAmount > 0) {
      // Once boosting, stay active while held until the tank is empty;
      // starting a boost needs at least minActivate in reserve.
      active = this._nitroActive ? wantBoost : wantBoost && this._nitroAmount >= cfg.minActivate;
    }
    this._nitroActive = active;
    if (active) {
      this._nitroAmount = Math.max(0, this._nitroAmount - cfg.drainPerSec * dt);
      this._nitroRegenTimer = cfg.regenDelay;
      if (this._nitroAmount <= 0) this._nitroActive = false;
    } else if (this._nitroRegenTimer > 0) {
      this._nitroRegenTimer -= dt;
    } else {
      let regen = cfg.regenPerSec;
      if (this.physics.drifting) regen += cfg.driftRegenBonus;
      this._nitroAmount = Math.min(this.nitroCapacity, this._nitroAmount + regen * dt);
    }
    // Smooth engagement/disengagement of the boost factor.
    const target = this._nitroActive ? 1 : 0;
    const step = cfg.rampRate * dt;
    this._boostFactor =
      target > this._boostFactor
        ? Math.min(target, this._boostFactor + step)
        : Math.max(target, this._boostFactor - step);

    this.physics.update(dt, input, this._boostFactor);
  }

  getEffectsTelemetry() {
    return this._syncTelemetry();
  }

  /** Phase 7 shop service: refill the nitro tank. Returns true if it changed. */
  get nitroCapacity() {
    return CONFIG.nitro.capacity * (1 + 0.25 * (this.nitroLevel || 0));
  }

  refillNitro() {
    const before = this._nitroAmount;
    this._nitroAmount = this.nitroCapacity;
    this._nitroActive = false;
    return this._nitroAmount > before + 0.5;
  }

  _syncTelemetry() {
    const p = this.physics;
    const t = this._telemetry;
    const fx = p.forwardX;
    const fy = p.forwardY;
    const rx = Math.cos(p.angle);
    const ry = Math.sin(p.angle);
    const back = CONFIG.player.rearAxleOffset;
    const halfTrack = CONFIG.player.wheelTrack / 2;

    t.x = p.x;
    t.y = p.y;
    t.angle = p.angle;
    t.speed = p.speed;
    t.totalSpeed = p.totalSpeed;
    t.lateralSpeed = p.lateralSpeed;
    t.slipSpeed = p.slipSpeed;
    t.driftIntensity = p.driftIntensity;
    t.drifting = p.drifting;
    t.handbrake = p.handbrake;
    t.braking = p.braking;
    t.onHardSurface = p.onHardSurface;
    t.forwardX = fx;
    t.forwardY = fy;
    t.rearLeftX = p.x - fx * back - rx * halfTrack;
    t.rearLeftY = p.y - fy * back - ry * halfTrack;
    t.rearRightX = p.x - fx * back + rx * halfTrack;
    t.rearRightY = p.y - fy * back + ry * halfTrack;
    return t;
  }

  canOccupy(px, py) {
    return this.physics.canOccupy(px, py);
  }

  get x() {
    return this.physics.x;
  }

  get y() {
    return this.physics.y;
  }

  get angle() {
    return this.physics.angle;
  }

  get vx() {
    return this.physics.vx;
  }

  get vy() {
    return this.physics.vy;
  }

  get speed() {
    return this.physics.speed;
  }

  get lateralSpeed() {
    return this.physics.lateralSpeed;
  }

  get totalSpeed() {
    return this.physics.totalSpeed;
  }

  get slipSpeed() {
    return this.physics.slipSpeed;
  }

  get steer() {
    return this.physics.steer;
  }

  get driftIntensity() {
    return this.physics.driftIntensity;
  }

  get drifting() {
    return this.physics.drifting;
  }

  get traction() {
    return this.physics.traction;
  }

  get handbrake() {
    return this.physics.handbrake;
  }

  get braking() {
    return this.physics.braking;
  }

  get throttle() {
    return this.physics.throttle;
  }

  get collided() {
    return this.physics.collided;
  }

  get distanceTravelled() {
    return this.physics.distanceTravelled;
  }

  get onHardSurface() {
    return this.physics.onHardSurface;
  }

  get forwardX() {
    return this.physics.forwardX;
  }

  get forwardY() {
    return this.physics.forwardY;
  }

  /** Nitro meter (0..capacity). */
  get nitroAmount() {
    return this._nitroAmount;
  }

  /** Nitro meter as a 0..1 fraction of capacity (HUD bar). */
  get nitroFraction() {
    return Math.max(0, Math.min(1, this._nitroAmount / this.nitroCapacity));
  }

  get nitroActive() {
    return this._nitroActive;
  }

  /** Smoothed 0..1 boost factor currently applied by the physics core. */
  get nitroBoosting() {
    return this._boostFactor;
  }
}
