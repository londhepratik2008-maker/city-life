import { CarFollowingModel, pickDriverProfile } from './CarFollowingModel.js';
import { RNG } from '../core/rng.js';

/**
 * TrafficVehicleAI — the driver brain attached to one civilian vehicle.
 *
 * Combines, each frame (with profile-shaped reaction lag on leader data):
 *   - IDM car-following against the perceived leader,
 *   - signal state from TrafficLightManager (fresh every frame — lights
 *     are infrastructure, perceived continuously),
 *   - stop-line braking profiles and yellow-light stop/go decisions,
 *   - junction entry permission from IntersectionManager.
 * Returns a smooth speed cap; TrafficVehicle's own accel/brake limits do
 * the rest, so speeds never jump.
 */
export class TrafficVehicleAI {
  constructor(vehicle, profile = null) {
    this.vehicle = vehicle;
    this.profile = profile || pickDriverProfile();
    this.model = new CarFollowingModel(this.profile);
    this.desiredSpeed = this.model.desiredSpeed(vehicle);
    this.rng = new RNG();
    this._perceiveTimer = this.rng.float(0, this.profile.reactionDelay);
    this._snapshot = { gap: Infinity, leaderSpeed: -1, leader: null };
    this._egoSinceSnap = 0;
    this.committed = false; // decided to proceed (yellow) / inside junction
    this._yellowLatch = null; // 'stop' | 'go' once decided this yellow episode
    this.signalAction = 'none'; // 'stop' | 'proceed' | 'none' (debug/recovery)
    this.approach = null;
    this.applyProfile(vehicle);
  }

  /** Bake profile traits into the vehicle's own physics fields. */
  applyProfile(vehicle) {
    const p = this.profile;
    vehicle.targetSpeed = this.desiredSpeed;
    if (vehicle.type) {
      vehicle.acceleration = Math.round((vehicle.type.acceleration ?? 180) * p.accelMul);
      vehicle.stopDeceleration = Math.round((vehicle.type.brake ?? 450) * p.brakeMul);
      vehicle.maxSpeed = Math.max(vehicle.maxSpeed || 0, this.desiredSpeed);
    }
  }

  /**
   * @param env { perception, lights, intersections, queues, simTime, vehicles, player }
   * @returns speed cap (px/s) for this frame
   */
  update(dt, env) {
    const v = this.vehicle;
    if ((v.damage || 0) >= 100) {
      // Disabled by damage: hold position until recycled/repaired by pool reset.
      this.signalAction = 'none';
      this.approach = null;
      return 0;
    }
    const profile = this.profile;

    // --- staggered perception refresh (reaction delay) ---
    // MEDIUM tier: perception refreshes ~3x less often (Phase 5 tiers).
    this._perceiveTimer -= dt * (env.tier === 'medium' ? 0.34 : 1);
    if (this._perceiveTimer <= 0 || !this._snapshot) {
      this._snapshot = env.perception.computeLeader(v, env.candidates || env.vehicles, env.player);
      this._perceiveTimer = profile.reactionDelay * (0.8 + this.rng.float(0, 0.4));
      this._egoSinceSnap = 0;
    }
    this._egoSinceSnap += Math.abs(v.speed || 0) * dt;
    const gap = this._snapshot.leaderSpeed >= 0
      ? Math.max(0, this._snapshot.gap - this._egoSinceSnap)
      : Infinity;

    // --- car following (IDM) ---
    let cap = this.model.followCap({
      speed: v.speed || 0,
      desiredSpeed: this.desiredSpeed,
      gap,
      leaderSpeed: this._snapshot.leaderSpeed,
      accel: v.acceleration,
      dt,
    });

    // --- junction / signal behaviour (fresh perception) ---
    const capBeforeSignal = cap;
    this.signalAction = 'none';
    const approach = env.intersections.approachInfo(v, 320);
    this.approach = approach;
    if (approach) {
      if (approach.inside) {
        this.committed = true;
      } else if (approach.controller && env.lights) {
        const state = env.lights.stateForHeading(approach.controller, v.headingIndex, env.simTime);
        this.lastSignalState = state;
        if (state === 'red' && !this.committed) {
          cap = Math.min(cap, this.model.stopSpeed(Math.max(0, approach.distToLine - 6), v.speed || 0));
          this.signalAction = 'stop';
        } else if (state === 'yellow' && !this.committed) {
          // Latch the decision at yellow onset: re-evaluating each frame
          // would flip to "proceed" once braking brings the car close.
          if (this._yellowLatch === null) {
            this._yellowLatch = this.model.canStopComfortably(approach.distToLine, v.speed || 0) ? 'stop' : 'go';
          }
          if (this._yellowLatch === 'stop') {
            cap = Math.min(cap, this.model.stopSpeed(Math.max(0, approach.distToLine - 12), v.speed || 0));
            this.signalAction = 'stop';
          } else {
            this.committed = true; // too late to stop comfortably: proceed
            this.signalAction = 'proceed';
          }
        } else if (state === 'green') {
          this.signalAction = 'proceed';
          // Even on green, don't enter a junction blocked by cross traffic.
          if (!env.intersections.canEnter(v, approach.rect)) {
            cap = Math.min(cap, this.model.stopSpeed(approach.distToLine, v.speed || 0));
            this.signalAction = 'stop';
          }
        }
      } else {
        // Unsignalized junction: yield to conflicting traffic inside.
        // (MEDIUM tier skips this check — basic spacing via following only.)
        this.lastSignalState = 'none';
        if (env.tier !== 'medium' && !env.intersections.canEnter(v, approach.rect)) {
          cap = Math.min(cap, this.model.stopSpeed(approach.distToLine, v.speed || 0));
          this.signalAction = 'stop';
        }
      }
      if (!approach.inside && this.signalAction === 'proceed') {
        // keep committed until inside (set above when inside)
      }
    } else {
      this.committed = false;
      this._yellowLatch = null;
      this.lastSignalState = null;
    }
    if (this.lastSignalState !== 'yellow') this._yellowLatch = null;

    // Bugfix (signal deadlock breaker): the longest legitimate red is
    // ~26s (22s green + 3s yellow + 1s all-red for the other axis). A
    // vehicle still held at a stop well past that is deadlocked (e.g.
    // held by canEnter against a perpendicular stream that never clears,
    // or an approach computed from a rail-band tile) — commit and proceed;
    // leader-following caps still apply, so this cannot cause collisions.
    if (this.signalAction === 'stop' && Math.abs(v.speed || 0) < 3) {
      this._signalStopT = (this._signalStopT || 0) + dt;
    } else {
      this._signalStopT = 0;
    }
    if (this._signalStopT > 28) {
      this.committed = true;
      this.signalAction = 'proceed';
      cap = capBeforeSignal;
      this._signalStopT = 0;
    }

    return Math.max(0, cap);
  }

  /** Legitimately stopped: at a red/yellow stop, or queued behind a leader. */
  isLegitimatelyStopped() {
    if (this.signalAction === 'stop') return true;
    return this._snapshot.leaderSpeed >= 0 && this._snapshot.leaderSpeed < 2;
  }
}
