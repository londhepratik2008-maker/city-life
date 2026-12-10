/**
 * CarFollowingModel — simplified IDM-style (Intelligent Driver Model)
 * speed control plus driver behaviour profiles.
 *
 * The model never changes speed instantly: it returns a smooth speed cap
 * derived from comfortable acceleration/braking, and TrafficVehicle's own
 * acceleration/brake limits shape the actual approach to that cap.
 *
 *   s*  = minGap + v·T + v·Δv / (2·√(a·b))        (desired dynamic gap)
 *   acc = a·(1 − (v/v0)⁴) − a·(s-star/gap)²        (IDM acceleration)
 */

/** Driver profiles (subtle behavioural variation, spec §8). */
export const DRIVER_PROFILES = {
  calm:      { speedFactor: 0.8,  minGap: 20, headway: 1.7, accelMul: 0.8,  brakeMul: 0.8,  brakeComfort: 150, reactionDelay: 0.9,  weight: 3 },
  normal:    { speedFactor: 0.95, minGap: 14, headway: 1.3, accelMul: 1.0,  brakeMul: 1.0,  brakeComfort: 175, reactionDelay: 0.6,  weight: 5 },
  impatient: { speedFactor: 1.08, minGap: 9,  headway: 0.85, accelMul: 1.25, brakeMul: 1.1,  brakeComfort: 205, reactionDelay: 0.35, weight: 2 },
  cautious:  { speedFactor: 0.85, minGap: 24, headway: 1.9, accelMul: 0.75, brakeMul: 0.9,  brakeComfort: 140, reactionDelay: 1.1,  weight: 2 },
  fast:      { speedFactor: 1.12, minGap: 11, headway: 1.0, accelMul: 1.3,  brakeMul: 1.15, brakeComfort: 195, reactionDelay: 0.5,  weight: 1 },
};

export function pickDriverProfile() {
  let total = 0;
  for (const name of Object.keys(DRIVER_PROFILES)) total += DRIVER_PROFILES[name].weight;
  let roll = Math.random() * total;
  for (const [name, p] of Object.entries(DRIVER_PROFILES)) {
    roll -= p.weight;
    if (roll <= 0) return { name, ...p };
  }
  return { name: 'normal', ...DRIVER_PROFILES.normal };
}

export class CarFollowingModel {
  constructor(profile) {
    this.profile = profile;
  }

  /** Desired free-flow speed for this driver in this vehicle type. */
  desiredSpeed(vehicle) {
    const typeMax = vehicle.maxSpeed ?? vehicle.type?.maxSpeed ?? 90;
    return Math.min(typeMax, typeMax * this.profile.speedFactor);
  }

  /**
   * IDM speed cap for following a leader.
   * gap: bumper-to-bumper-ish distance (leader centre distance minus
   * vehicle lengths, computed by perception). leaderSpeed < 0 = no leader.
   */
  followCap({ speed, desiredSpeed, gap, leaderSpeed, accel, dt }) {
    const p = this.profile;
    if (leaderSpeed === undefined || leaderSpeed < 0 || gap === null || gap === undefined) {
      return desiredSpeed;
    }
    const a = Math.max(10, accel || 150);
    const b = Math.max(10, p.brakeComfort);
    const dv = speed - leaderSpeed;
    const sStar = p.minGap + Math.max(0, speed * p.headway + (speed * dv) / (2 * Math.sqrt(a * b)));
    const ratio = desiredSpeed > 0 ? speed / desiredSpeed : 0;
    let acc = a * (1 - Math.pow(ratio, 4));
    acc -= a * Math.pow(sStar / Math.max(1, gap), 2);
    const cap = speed + acc * Math.max(0, dt || 0.016);
    return Math.max(0, Math.min(desiredSpeed, cap));
  }

  /**
   * Speed cap that brings the vehicle smoothly to rest at a stop line
   * `distToLine` px ahead (kinematic braking profile at comfortable
   * deceleration). Returns Infinity when no constraint applies.
   */
  stopSpeed(distToLine, speed) {
    if (distToLine === null || distToLine === undefined) return Infinity;
    if (distToLine <= 0) return 0;
    const b = Math.max(10, this.profile.brakeComfort);
    return Math.sqrt(2 * b * distToLine);
  }

  /** Can the vehicle still stop comfortably before the line? */
  canStopComfortably(distToLine, speed) {
    if (distToLine === null || distToLine === undefined) return false;
    const b = Math.max(10, this.profile.brakeComfort);
    return distToLine > (speed * speed) / (2 * b) + 8;
  }
}
