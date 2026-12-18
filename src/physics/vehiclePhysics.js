import { clamp, damp, lerp } from '../core/math.js';
import { TileType } from '../world/tileTypes.js';

/** Unit footprint offsets: four corners plus four edge midpoints. */
const FOOTPRINT = [
  -1, -1,
  1, -1,
  -1, 1,
  1, 1,
  0, -1,
  0, 1,
  -1, 0,
  1, 0,
];

/**
 * Surfaces that behave like tarmac for grip/skid purposes. Everything else
 * (grass, sand, dirt, fields) is treated as loose ground.
 */
const HARD_SURFACES = new Set([
  TileType.ROAD,
  TileType.PARKING,
  TileType.SIDEWALK,
  TileType.PLAZA,
  TileType.PARK_PATH,
  TileType.WOOD,
]);

/**
 * Arcade vehicle physics, independent of rendering and input plumbing.
 *
 * The model keeps world-space velocity plus a heading. Each substep the
 * velocity is decomposed into forward/lateral components, engine and tyre
 * forces are applied, and the result is rebuilt in world space. Rotating the
 * heading never rotates the velocity vector for free, so lateral slip (and
 * therefore drifting) falls out naturally when grip is low.
 *
 * All tuning lives in CONFIG.physics. The constructor takes the world for
 * collision/surface queries and a body descriptor (width, length).
 */
export class VehiclePhysics {
  constructor(world, config, body = {}) {
    this.world = world;
    this.cfg = config;
    this.body = {
      width: body.width ?? 26,
      length: body.length ?? 48,
    };

    this.x = 0;
    this.y = 0;
    this.angle = 0;
    this.vx = 0;
    this.vy = 0;

    this.steer = 0;
    this.yawRate = 0; // smoothed angular velocity (rad/s)
    this.speed = 0; // signed forward speed (px/s)
    this.lateralSpeed = 0; // signed sideways speed (px/s)
    this.totalSpeed = 0;
    this.slipSpeed = 0;

    this.throttle = false;
    this.braking = false;
    this.handbrake = false;
    this.collided = false;

    this.onHardSurface = true;
    this.driftIntensity = 0;
    this.drifting = false;
    this.traction = 1;
    this.distanceTravelled = 0;

    // Reused every frame so input handling never allocates while driving.
    this._controls = { throttle: 0, brake: 0, steer: 0, handbrake: 0, boost: 0 };
  }

  reset(x, y, angle = 0) {
    this.placeAt(x, y, angle);
    this.distanceTravelled = 0;
  }

  /** Teleport/respawn without carrying momentum. */
  placeAt(x, y, angle = 0) {
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.vx = 0;
    this.vy = 0;
    this.steer = 0;
    this.yawRate = 0;
    this.speed = 0;
    this.lateralSpeed = 0;
    this.totalSpeed = 0;
    this.slipSpeed = 0;
    this.throttle = false;
    this.braking = false;
    this.handbrake = false;
    this.collided = false;
    this.driftIntensity = 0;
    this.drifting = false;
    this.traction = 1;
    this.onHardSurface = this._surfaceHard();
  }

  get forwardX() {
    return Math.sin(this.angle);
  }

  get forwardY() {
    return -Math.cos(this.angle);
  }

  /**
   * Advance the simulation. dt is split into fixed substeps so the result is
   * independent of the rendering frame rate.
   */
  update(dt, input, boostFactor = 0) {
    if (!(dt > 0)) return;

    const controls = this._controls;
    controls.throttle = input.isDown('accelerate') ? 1 : 0;
    controls.brake = input.isDown('brake') ? 1 : 0;
    controls.steer =
      (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    controls.handbrake = input.isDown('handbrake') ? 1 : 0;
    controls.boost = Math.max(0, Math.min(1, boostFactor || 0));

    const maxStep = this.cfg.maxStep || 1 / 120;
    const steps = Math.max(1, Math.min(12, Math.ceil(dt / maxStep)));
    const h = dt / steps;

    this.collided = false;
    for (let i = 0; i < steps; i++) this._step(h, controls);
    this._finish(dt, controls);
  }

  /* --------------------------------------------------------------- stepping */

  _step(h, controls) {
    const cfg = this.cfg;
    const handbrake = controls.handbrake > 0;

    const forwardBefore = this.vx * this.forwardX + this.vy * this.forwardY;
    const lateralBefore =
      this.vx * Math.cos(this.angle) + this.vy * Math.sin(this.angle);

    const hard = this._surfaceHard();
    this.onHardSurface = hard;
    const dragMul = hard ? 1 : cfg.surface.offRoadDrag;
    const gripMul = hard ? 1 : cfg.surface.offRoadGrip;

    // --- engine / brakes -------------------------------------------------
    const boost = controls.boost || 0;
    const effMaxSpeed = Math.min(
      cfg.engine.maxSpeed + boost * (cfg.engine.boostMaxSpeed || 0),
      cfg.engine.hardMaxSpeed ?? Infinity, // player speed cap (100 km/h)
    );
    let forward = forwardBefore;
    let engine = 0;
    if (controls.throttle) {
      const speedRatio = clamp(forward / effMaxSpeed, 0, 1);
      const falloff = 1 - cfg.engine.torqueFalloff * speedRatio * speedRatio;
      engine =
        cfg.engine.acceleration *
        falloff *
        (handbrake ? cfg.handbrake.engineFactor : 1) +
        boost * (cfg.engine.boostAcceleration || 0);
    }

    let brakeAccel = 0;
    if (controls.brake) {
      if (forward > 2) {
        brakeAccel = -cfg.brakes.deceleration;
      } else if (forward > -cfg.engine.reverseMaxSpeed) {
        brakeAccel = -cfg.engine.reverseAcceleration;
      }
    }

    forward += (engine + brakeAccel) * h;

    // --- rolling resistance / aero drag ---------------------------------
    const drag =
      cfg.friction.rollingResistance * dragMul +
      cfg.friction.aerodynamicDrag * Math.abs(forward) * dragMul;
    if (forward > 0) forward = Math.max(0, forward - drag * h);
    else if (forward < 0) forward = Math.min(0, forward + drag * h);

    // Handbrake slows the car only gently; momentum is the point.
    if (handbrake) {
      if (forward > 0) forward = Math.max(0, forward - cfg.handbrake.drag * h);
      else if (forward < 0) forward = Math.min(0, forward + cfg.handbrake.drag * h);
    }

    // Soft speed caps (snapping would make entering grass feel like a wall).
    // The forward pull-down rate scales with boost: at full boost the engine
    // alone would overpower a fixed 320 rate and speed would run away past
    // the boosted cap instead of settling on it.
    const maxForward =
      effMaxSpeed * (hard ? 1 : cfg.surface.offRoadMaxSpeed);
    const maxReverse =
      cfg.engine.reverseMaxSpeed * (hard ? 1 : cfg.surface.offRoadMaxSpeed);
    const capRate = 320 + boost * 1400;
    if (forward > maxForward) {
      forward -= Math.min(forward - maxForward, capRate * h);
    } else if (forward < -maxReverse) {
      forward += Math.min(-maxReverse - forward, 320 * h);
    }

    // --- steering --------------------------------------------------------
    const speedForSteer = Math.abs(forward);
    const speedT = clamp(speedForSteer / cfg.steering.fullLockSpeed, 0, 1);
    const steerLimit = lerp(
      cfg.steering.maxSteerLow,
      cfg.steering.maxSteerHigh,
      speedT,
    );
    const steerTarget = controls.steer * steerLimit;
    const steerRate =
      controls.steer !== 0 ? cfg.steering.response : cfg.steering.returnRate;
    this.steer = damp(this.steer, steerTarget, steerRate, h);

    // --- tyre grip -------------------------------------------------------
    const lateralGrip = handbrake
      ? cfg.handbrake.lateralGrip
      : cfg.grip.lateral;
    const lateral = lateralBefore * Math.exp(-lateralGrip * gripMul * h);

    // Rebuild world velocity using the current heading. The heading update
    // below deliberately does NOT rotate this vector.
    this.vx = forward * this.forwardX + lateral * Math.cos(this.angle);
    this.vy = forward * this.forwardY + lateral * Math.sin(this.angle);

    // --- yaw (speed dependent, reversed when backing up) -----------------
    const speedRatio = clamp(
      Math.abs(forward) / cfg.engine.maxSpeed,
      0,
      1,
    );
    const yawScale = lerp(
      cfg.steering.yawScaleLow,
      cfg.steering.yawScaleHigh,
      speedRatio,
    );
    // Arcade-proportioned steering: sin() keeps the response linear for small
    // inputs (no tan() mush at low steer) while saturating at full lock.
    let yaw =
      (forward / cfg.steering.wheelbase) * Math.sin(this.steer) * yawScale;
    if (handbrake) {
      // Drifting gets a stronger rotation assist, but never enough to
      // produce an uncontrollable spin.
      yaw *= cfg.handbrake.yawBoost;
      const maxYawRate = 3.4; // rad/s ceiling during drift
      yaw = Math.min(yaw, maxYawRate);
    }

    // Smooth the yaw rate itself: steering feels progressive instead of
    // snapping the whole car around on the first frame of input.
    this.yawRate = damp(this.yawRate, yaw, cfg.steering.yawResponse, h);

    // Rotating into a wall must not push the body inside it — that is what
    // used to leave the car wedged on building corners. Try the full turn,
    // then a partial turn, and finally keep the old heading.
    const previousAngle = this.angle;
    const fullAngle = wrapAngle(previousAngle + this.yawRate * h);
    if (this._canRotateTo(fullAngle)) {
      this.angle = fullAngle;
    } else {
      const partialAngle = wrapAngle(previousAngle + this.yawRate * h * 0.35);
      if (this._canRotateTo(partialAngle)) {
        this.angle = partialAngle;
        this.yawRate *= 0.7;
      } else {
        this.angle = previousAngle;
        this.yawRate *= 0.2;
      }
    }

    // --- integrate position with axis-separated collision ----------------
    const beforeX = this.x;
    const beforeY = this.y;

    this._moveAxis(this.vx * h, 0);
    this._moveAxis(0, this.vy * h);

    // Hard map boundary.
    const margin = 40;
    const maxX = this.world.width * this.world.tileSize - margin;
    const maxY = this.world.height * this.world.tileSize - margin;
    if (this.x < margin) {
      this.x = margin;
      this.vx = Math.max(0, this.vx);
    } else if (this.x > maxX) {
      this.x = maxX;
      this.vx = Math.min(0, this.vx);
    }
    if (this.y < margin) {
      this.y = margin;
      this.vy = Math.max(0, this.vy);
    } else if (this.y > maxY) {
      this.y = maxY;
      this.vy = Math.min(0, this.vy);
    }

    this.distanceTravelled += Math.hypot(this.x - beforeX, this.y - beforeY);
  }

  /* -------------------------------------------------------------- finishing */

  _finish(dt, controls) {
    const forward = this.vx * this.forwardX + this.vy * this.forwardY;
    const lateral =
      this.vx * Math.cos(this.angle) + this.vy * Math.sin(this.angle);

    this.speed = forward;
    this.lateralSpeed = lateral;
    this.totalSpeed = Math.hypot(this.vx, this.vy);
    this.slipSpeed = Math.abs(lateral);

    // Stop microscopic creep when the player is not asking for power.
    if (!controls.throttle && !controls.brake && this.totalSpeed < 1.2) {
      this.vx = 0;
      this.vy = 0;
      this.speed = 0;
      this.lateralSpeed = 0;
      this.totalSpeed = 0;
      this.slipSpeed = 0;
    }

    this.throttle = controls.throttle > 0;
    this.braking = controls.brake > 0 && this.speed > 6;
    this.handbrake = controls.handbrake > 0;

    const driftCfg = this.cfg.drift;
    let target = 0;
    if (this.totalSpeed > driftCfg.minSpeed) {
      target = clamp(
        (this.slipSpeed - driftCfg.slipStart) /
          (driftCfg.slipFull - driftCfg.slipStart),
        0,
        1,
      );
      if (this.handbrake) {
        const steerFactor = clamp(Math.abs(this.steer) / 0.3, 0, 1);
        target = Math.max(
          target,
          driftCfg.handbrakeBase + 0.35 * steerFactor,
        );
      }
    }

    this.driftIntensity = damp(
      this.driftIntensity,
      clamp(target, 0, 1),
      driftCfg.smoothing,
      dt,
    );
    this.drifting =
      this.driftIntensity > 0.2 && this.totalSpeed > driftCfg.minSpeed;
    this.traction = clamp(1 - this.driftIntensity * 0.8, 0.15, 1);
    this.onHardSurface = this._surfaceHard();
  }

  /* --------------------------------------------------------------- helpers */

  _surfaceHard() {
    const tx = Math.floor(this.x / this.world.tileSize);
    const ty = Math.floor(this.y / this.world.tileSize);
    return HARD_SURFACES.has(this.world.tileAt(tx, ty));
  }

  /**
   * Move along one axis, stopping flush against obstacles and rebounding with
   * a short, damped bounce. Axis separation lets the car slide along walls.
   */
  _moveAxis(dx, dy) {
    if (dx === 0 && dy === 0) return;

    const nextX = this.x + dx;
    const nextY = this.y + dy;
    if (this._canMoveTo(nextX, nextY)) {
      this.x = nextX;
      this.y = nextY;
      return;
    }

    // Last free position, refined so no visible gap opens at the wall.
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 6; i++) {
      const mid = (lo + hi) * 0.5;
      if (this._canMoveTo(this.x + dx * mid, this.y + dy * mid)) lo = mid;
      else hi = mid;
    }
    this.x += dx * lo;
    this.y += dy * lo;
    this.collided = true;

    // Leave a hair of clearance so the next substep cannot re-penetrate.
    const skin = this.cfg.collision.skin ?? 0;
    if (skin > 0) {
      const len = Math.hypot(dx, dy) || 1;
      const nx = this.x - (dx / len) * skin;
      const ny = this.y - (dy / len) * skin;
      if (this._canMoveTo(nx, ny)) {
        this.x = nx;
        this.y = ny;
      }
    }

    const bounce = this.cfg.collision.restitution;
    if (dx !== 0) {
      this.vx = -this.vx * bounce;
      if (Math.abs(this.vx) < 8) this.vx = 0;
    }
    if (dy !== 0) {
      this.vy = -this.vy * bounce;
      if (Math.abs(this.vy) < 8) this.vy = 0;
    }
  }

  /**
   * Movement test that also permits escaping if an external teleport or a
   * previous state left the footprint overlapping a solid tile: keep any move
   * that reduces the number of penetrating sample points.
   */
  _canMoveTo(px, py) {
    const current = this._overlapCount(this.x, this.y, this.angle);
    if (current === 0) return this.canOccupy(px, py);
    // Already overlapping (e.g. after a teleport or a very tight squeeze):
    // permit travel that does not sink deeper so the car can always drive,
    // slide or reverse back out instead of being welded in place.
    return this._overlapCount(px, py, this.angle) <= current;
  }

  /** Rotation test that also lets an overlapping car pivot back to freedom. */
  _canRotateTo(angle) {
    const current = this._overlapCount(this.x, this.y, this.angle);
    if (current === 0) return this.canOccupy(this.x, this.y, angle);
    return this._overlapCount(this.x, this.y, angle) <= current;
  }

  /** Full car footprint test against the tile collision map. */
  canOccupy(px, py, angle = this.angle) {
    return this._overlapCount(px, py, angle) === 0;
  }

  _overlapCount(px, py, angle) {
    const halfW = this.body.width / 2;
    const halfL = this.body.length / 2;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    let hits = 0;

    for (let i = 0; i < FOOTPRINT.length; i += 2) {
      const lx = FOOTPRINT[i] * halfW;
      const ly = FOOTPRINT[i + 1] * halfL;
      const wx = px + lx * cos - ly * sin;
      const wy = py + lx * sin + ly * cos;
      if (this.world.isSolidAtPixel(wx, wy)) hits++;
    }
    return hits;
  }
}

function wrapAngle(angle) {
  if (angle > Math.PI) return angle - Math.PI * 2;
  if (angle < -Math.PI) return angle + Math.PI * 2;
  return angle;
}
