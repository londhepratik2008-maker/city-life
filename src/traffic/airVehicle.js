import { clamp, lerp } from '../core/math.js';

/**
 * Flying vehicle (Phase 6): helicopters, twin props, airliners, jets and
 * biplanes. These do not share the road model at all — they cruise on their
 * own waypoint circuit at a real altitude, banking into turns.
 *
 * Physics model (arcade-flavoured but consistent):
 *  • forward speed accelerates/decelerates toward a type target;
 *  • yaw is rate-limited by the aircraft's turnRate — airliners bank wide,
 *    helicopters pivot tightly;
 *  • bank angle lags the yaw input (visual roll);
 *  • altitude eases toward a type-specific cruise band with a gentle bob;
 *  • helicopters can hover (target speed ~0) and hold position;
 *  • the aircraft never leaves the map — it steers back inside.
 *
 * Position (x, y) is the ground-projected point. The renderer offsets a
 * shadow using `altitude` to sell height.
 */

const TAU = Math.PI * 2;

function wrapAngle(a) {
  let v = a;
  while (v > Math.PI) v -= TAU;
  while (v < -Math.PI) v += TAU;
  return v;
}

export class AirVehicle {
  constructor(world, opts = {}) {
    this.world = world;
    this.id = opts.id ?? AirVehicle.nextId++;
    this.type = opts.type;
    this.typeId = this.type ? this.type.id : 'unknown';
    this.kind = this.type ? this.type.kind : 'heli';

    this.x = opts.x ?? 0;
    this.y = opts.y ?? 0;
    this.angle = opts.angle ?? 0;
    this.speed = opts.speed ?? this.type?.maxSpeed ?? 90;
    this.baseAltitude = opts.altitude
      ?? ((this.type?.altMin ?? 110) + Math.random() * ((this.type?.altMax ?? 190) - (this.type?.altMin ?? 110)));
    this.altitude = this.baseAltitude;

    this.bank = 0;
    this.rotorPhase = Math.random() * TAU;
    this.age = 0;
    this._bobPhase = Math.random() * TAU;

    // Helicopter hover cycle: cruise for a while, then hold station.
    this._hovering = false;
    this._hoverTimer = 4 + Math.random() * 6;

    // Pinned waypoint (response aircraft): the owner sets `waypoint` every
    // frame (e.g. a follow point around the player); never repick randomly
    // and ease speed toward the point instead of the hover cycle.
    this.pinnedWaypoint = !!opts.pinnedWaypoint;

    this.waypoint = opts.waypoint || this._pickWaypoint(world);
  }

  _pickWaypoint(world) {
    const ts = world.tileSize;
    const w = world.width * ts;
    const h = world.height * ts;
    const margin = ts * 8;
    return {
      x: margin + Math.random() * Math.max(1, w - margin * 2),
      y: margin + Math.random() * Math.max(1, h - margin * 2),
    };
  }

  update(dt, world = this.world) {
    if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60;
    this.age += dt;
    const type = this.type;

    /* ------------------------------------------------------- waypoint */
    if (!this.waypoint) this.waypoint = this._pickWaypoint(world);
    let dx = this.waypoint.x - this.x;
    let dy = this.waypoint.y - this.y;
    let dist = Math.hypot(dx, dy);
    if (dist < 100 && !this.pinnedWaypoint) {
      this.waypoint = this._pickWaypoint(world);
      dx = this.waypoint.x - this.x;
      dy = this.waypoint.y - this.y;
      dist = Math.hypot(dx, dy);
    }

    /* -------------------------------------------------------- steering */
    const desiredAngle = Math.atan2(dx, -dy);
    const diff = wrapAngle(desiredAngle - this.angle);
    const maxYaw = (type?.turnRate ?? 1.5) * dt;
    this.angle = wrapAngle(this.angle + clamp(diff, -maxYaw, maxYaw));

    // Bank lags yaw; airliners roll more slowly and shallower.
    const bankTarget = clamp(diff * 1.15, -0.62, 0.62) * (this.kind === 'airliner' ? 0.75 : 1);
    this.bank = lerp(this.bank, bankTarget, clamp(dt * 3.5, 0, 1));

    /* ----------------------------------------------------------- speed */
    let targetSpeed = type?.maxSpeed ?? 90;
    if (this.pinnedWaypoint) {
      // Ease toward the held point: fast far away, near-hover on arrival.
      // Response aircraft (the only pinned users) may exceed their cruise
      // cap when far behind a fleeing player, up to ~300px/s.
      targetSpeed = clamp(dist * 1.1, 4, Math.max((type?.maxSpeed ?? 90) * 0.85, 300));
    } else if (this.kind === 'heli') {
      this._hoverTimer -= dt;
      if (this._hoverTimer <= 0) {
        this._hovering = !this._hovering;
        this._hoverTimer = this._hovering ? 4 + Math.random() * 7 : 6 + Math.random() * 8;
      }
      if (this._hovering) targetSpeed = 6;
      else targetSpeed = (type?.maxSpeed ?? 90) * 0.82;
    } else {
      // Banked turns bleed speed; aligning on a straight accelerates.
      const turnPenalty = clamp(1 - Math.abs(diff) * 0.28, 0.72, 1);
      targetSpeed = (type?.maxSpeed ?? 120) * turnPenalty;
      const minSpeed = type?.minSpeed ?? targetSpeed * 0.5;
      targetSpeed = Math.max(targetSpeed, minSpeed);
    }
    const accel = type?.acceleration ?? 80;
    if (targetSpeed > this.speed) this.speed = Math.min(targetSpeed, this.speed + accel * dt);
    else this.speed = Math.max(targetSpeed, this.speed - accel * 1.4 * dt);
    // Lift: aircraft cannot hover below their minimum speed.
    if (this.kind !== 'heli') this.speed = Math.max(this.speed, type?.minSpeed ?? 60);

    /* -------------------------------------------------------- altitude */
    const bobAmp = this.kind === 'heli' ? 6 : this.kind === 'jet' ? 14 : 10;
    const bobFreq = this.kind === 'heli' ? 1.3 : 0.65;
    const bob = Math.sin(this.age * bobFreq + this._bobPhase) * bobAmp;
    this.altitude = lerp(this.altitude, this.baseAltitude + bob, clamp(dt * 1.2, 0, 1));

    /* ----------------------------------------------------------- move */
    const fx = Math.sin(this.angle);
    const fy = -Math.cos(this.angle);
    this.x += fx * this.speed * dt;
    this.y += fy * this.speed * dt;

    // Keep inside the city: turn back toward the middle before the edge.
    const ts = world.tileSize;
    const w = world.width * ts;
    const h = world.height * ts;
    const edge = ts * 5;
    if (this.x < edge || this.x > w - edge || this.y < edge || this.y > h - edge) {
      this.x = clamp(this.x, edge, w - edge);
      this.y = clamp(this.y, edge, h - edge);
      this.waypoint = {
        x: w * 0.5 + (Math.random() * 2 - 1) * w * 0.28,
        y: h * 0.5 + (Math.random() * 2 - 1) * h * 0.28,
      };
    }

    this.rotorPhase = (this.rotorPhase + dt * (this.kind === 'heli' ? 28 : 9)) % TAU;
    return this;
  }

  get altitudeFraction() {
    const type = this.type;
    if (!type) return 0.5;
    const span = Math.max(1, type.altMax - type.altMin);
    return clamp((this.altitude - type.altMin) / span, 0, 1);
  }
}

AirVehicle.nextId = 500000;
