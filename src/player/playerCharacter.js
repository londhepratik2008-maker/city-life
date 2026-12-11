import { clamp, damp } from '../core/math.js';
import { TileType } from '../world/tileTypes.js';

/**
 * PlayerCharacter (Phase 7) — the on-foot player avatar, fully separate
 * from the vehicle controllers (PlayerCar physics / TrafficVehicle).
 *
 * Interface deliberately mirrors the NPC ped shape (x/y/angle in the
 * atan2(dx,-dy) convention, walkCycle/bobPhase animation fields, spriteKey)
 * plus the camera-target shape (forwardX/forwardY/speed), so the existing
 * pedestrian renderer, camera and HUD can consume it without special cases.
 *
 * Movement is acceleration-smoothed 8-way movement in world space
 * (independent of facing), axis-separated against solid tiles, then
 * pushed out of oriented vehicle footprints. Shift runs.
 */

export const PlayerMode = Object.freeze({
  DRIVING: 'driving',
  ON_FOOT: 'onFoot',
});

const WALK_SPEED = 108; // px/s
const RUN_SPEED = 192; // px/s (Shift)
const ACCEL_TIME = 0.12; // seconds to reach target velocity (damp lambda ~ 1/t)
const RADIUS = 6; // body radius for tile collision sampling
const TURN_RATE = 14; // rad/s, shortest-arc facing

const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export class PlayerCharacter {
  constructor(world) {
    this.world = world;
    this.spriteKey = 'char_player'; // ASSETS/sprites/characters/player.png (48x64 cells)
    this.isPlayerCharacter = true; // HUD/minimap distinguish car vs character focal
    this.stamina = 100; // Phase 8: sprint drains, meals/hospitals restore (0..100)
    this.state = 'player'; // distinct: renderer speech-bubble only fires for NPC 'talking'
    this.line = null;
    this.variant = 0;
    this.x = world.spawn.x;
    this.y = world.spawn.y;
    this.angle = world.spawn.angle || 0; // atan2(dx,-dy) convention: 0 = facing up/north
    this.vx = 0;
    this.vy = 0;
    this.speed = 0; // scalar px/s (camera interface)
    this.moving = false;
    this.running = false;
    this.walkCycle = 0; // px travelled (animation, distance-based like NPCs)
    this.bobPhase = 0;
    this.radius = RADIUS;
  }

  get forwardX() { return Math.sin(this.angle); }
  get forwardY() { return -Math.cos(this.angle); }

  placeAt(x, y, angle = this.angle) {
    this.x = x;
    this.y = y;
    this.angle = wrapAngle(angle);
    this.vx = 0;
    this.vy = 0;
    this.speed = 0;
    this.moving = false;
    this.running = false;
  }

  /** True when a body of this radius can stand at (x,y) on the tile grid. */
  canStand(x, y) {
    const r = this.radius;
    const pts = [
      [x, y],
      [x + r * 0.72, y + r * 0.72], [x - r * 0.72, y + r * 0.72],
      [x + r * 0.72, y - r * 0.72], [x - r * 0.72, y - r * 0.72],
      [x + r, y], [x - r, y],
    ];
    for (const [px, py] of pts) {
      if (this.world.isSolidAtPixel(px, py)) return false;
    }
    return true;
  }

  _surfaceFactor() {
    const ts = this.world.tileSize;
    const t = this.world.tileAt(Math.floor(this.x / ts), Math.floor(this.y / ts));
    // Soft ground slows the character; pavement/road/plaza/boardwalk is full pace.
    return (t === TileType.GRASS || t === TileType.SAND || t === TileType.DIRT || t === TileType.FIELD)
      ? 0.72
      : 1;
  }

  /**
   * @param input InputManager (axis + nitro-as-run)
   * @param vehicles oriented-box blockers {x,y,angle,halfWidth,halfLength}
   */
  update(dt, input, vehicles = []) {
    const axis = (input && typeof input.axis === 'object' && input.axis) || { x: 0, y: 0 };
    const wantRun = !!(input && typeof input.isDown === 'function' && input.isDown('nitro')) && this.stamina > 1;
    this.running = wantRun && (axis.x !== 0 || axis.y !== 0);
    // Stamina (Phase 8): sprinting drains, everything else recovers.
    this.stamina = clamp(this.stamina + (this.running ? -16 : 9) * dt, 0, 100);

    const len = Math.hypot(axis.x, axis.y);
    const maxSpeed = (wantRun ? RUN_SPEED : WALK_SPEED) * this._surfaceFactor();
    const targetVx = len > 0 ? (axis.x / len) * maxSpeed : 0;
    const targetVy = len > 0 ? (axis.y / len) * maxSpeed : 0;

    const lambda = 1 / ACCEL_TIME;
    this.vx = damp(this.vx, targetVx, lambda, dt);
    this.vy = damp(this.vy, targetVy, lambda, dt);
    if (Math.abs(this.vx) < 0.5) this.vx = 0;
    if (Math.abs(this.vy) < 0.5) this.vy = 0;

    // Axis-separated tile collision (slide along walls).
    let movedX = 0;
    let movedY = 0;
    const stepX = this.vx * dt;
    const stepY = this.vy * dt;
    if (this.canStand(this.x + stepX, this.y)) { this.x += stepX; movedX = stepX; }
    else this.vx = 0;
    if (this.canStand(this.x, this.y + stepY)) { this.y += stepY; movedY = stepY; }
    else this.vy = 0;

    // Vehicle footprints: push the (circular) body out of each oriented box.
    let pushedX = 0;
    let pushedY = 0;
    for (const v of vehicles) {
      const res = this._pushOutOfVehicle(v);
      pushedX += res.x;
      pushedY += res.y;
    }

    const dist = Math.hypot(movedX + pushedX, movedY + pushedY);
    if (dist > 0.05) {
      this.moving = true;
      this.walkCycle += dist;
      this.bobPhase += dt * (this.running ? 11 : 7);
      // Face travel direction, shortest arc (same convention as NPC _faceToward).
      const moveAngle = Math.atan2(movedX + pushedX || this.vx, -(movedY + pushedY || this.vy));
      const diff = wrapAngle(moveAngle - this.angle);
      const maxTurn = TURN_RATE * dt;
      this.angle = wrapAngle(this.angle + clamp(diff, -maxTurn, maxTurn));
    } else {
      this.moving = false;
      this.speed = 0;
    }
    // Keep the public speed honest for HUD/camera: actual ground speed.
    this.speed = dt > 0 ? dist / dt : 0;
  }

  /**
   * Circle (this body) vs oriented box (vehicle). Returns the push applied
   * this call (world px) after resolving the deepest overlap axis.
   */
  _pushOutOfVehicle(v) {
    if (!v || !Number.isFinite(v.x) || v.playerControlled) return { x: 0, y: 0 };
    const hw = (v.halfWidth ?? 11) + this.radius;
    const hl = (v.halfLength ?? 21) + this.radius;
    const dx = this.x - v.x;
    const dy = this.y - v.y;
    if (Math.abs(dx) > hl + hw || Math.abs(dy) > hl + hw) return { x: 0, y: 0 };
    const fx = Math.sin(v.angle || 0);
    const fy = -Math.cos(v.angle || 0);
    const rx = Math.cos(v.angle || 0);
    const ry = Math.sin(v.angle || 0);
    const lat = dx * rx + dy * ry; // along vehicle right
    const lon = dx * fx + dy * fy; // along vehicle forward
    if (Math.abs(lat) >= hw || Math.abs(lon) >= hl) return { x: 0, y: 0 };
    // Inside the expanded box: exit along the shallowest axis.
    const penLat = hw - Math.abs(lat);
    const penLon = hl - Math.abs(lon);
    let pushX = 0;
    let pushY = 0;
    if (penLat < penLon) {
      const s = lat >= 0 ? 1 : -1;
      pushX = rx * s * (penLat + 0.1);
      pushY = ry * s * (penLat + 0.1);
    } else {
      const s = lon >= 0 ? 1 : -1;
      pushX = fx * s * (penLon + 0.1);
      pushY = fy * s * (penLon + 0.1);
    }
    this.x += pushX;
    this.y += pushY;
    return { x: pushX, y: pushY };
  }
}
