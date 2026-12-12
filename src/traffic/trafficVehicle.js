import { CONFIG } from '../core/config.js';
import { clamp } from '../core/math.js';
import { TileType } from '../world/tileTypes.js';

/**
 * Traffic vehicle: AI-controlled civilian car (Stage 1 rebuild).
 * 
 * Navigation model:
 * - The car always follows a *lane waypoint*: the centre of the next road
 *   tile, offset to the left-hand side of its heading (left-hand traffic).
 * - Turn decisions are made when the car *arrives at a tile waypoint*
 *   (the junction decision point), choosing among the valid road exits
 *   of that tile. Reverse (U-turn) is allowed at any junction for LHT,
 *   not just dead ends.
 * - Movement is collision-checked against solid tiles with axis-separated
 *   sliding, so a car can never drive through buildings or water.
 * - If the car is ever found off-road (pushed, or a bad spawn), it steers
 *   back to the nearest road tile instead of wandering.
 * - A 1-tile sideways check distinguishes turns from lane changes on all
 *   road widths (2-tile or 3-tile), preventing constant turning on main roads.
 * - Pure Canvas 2D + vanilla ES modules. No game engine.
 */

const HEADING_ANGLES = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const HEADING_VEC = [
  { x: 0, y: -1 }, // North
  { x: 1, y: 0 }, // East
  { x: 0, y: 1 }, // South
  { x: -1, y: 0 }, // West
];
// Right-hand side of each heading (right-hand traffic lanes).
const RIGHT_VEC = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];
// Left-hand side of each heading (left-hand traffic lanes).
const LEFT_VEC = [
  { x: -1, y: 0 },
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
];

// Shared with SpawnValidator/SpawnPointManager so lanes are computed from
// exactly the same tables the simulation drives with.
export { HEADING_ANGLES, HEADING_VEC, RIGHT_VEC, LEFT_VEC };

export const LANE_OFFSET = 0; // px to the left of the tile-centre path (LHT).
                                    // offset 0 = dead centre in lane tile, 5px clearance to sidewalk.

const ARRIVE_RADIUS = 7; // px from a tile waypoint that counts as "arrived" (small = late, tight turns)
const ROUTE_ARRIVE_RADIUS = 10;
const HALF_WIDTH = 11; // collision footprint half extents (px)
const HALF_LENGTH = 18;

const wrapAngle = (a) => {
  let v = a;
  while (v > Math.PI) v -= Math.PI * 2;
  while (v < -Math.PI) v += Math.PI * 2;
  return v;
};

export class TrafficVehicle {
  constructor(world, opts = {}) {
    this.world = world;
    this.id = opts.id ?? TrafficVehicle.nextId;
    TrafficVehicle.nextId += 1;

    this.x = opts.x;
    this.y = opts.y;
    this.angle = opts.angle ?? 0;

    // Per-vehicle handling/physics from the catalog (Phase 6). A truck is
    // heavy, slow to stop and steers wide; a supercar is light and darty.
    this.type = opts.type ?? null;
    this.typeId = this.type ? this.type.id : 'generic';
    this.mass = this.type?.mass ?? 1;
    this.halfWidth = this.type?.dims?.hw ?? HALF_WIDTH;
    this.halfLength = this.type?.dims?.hl ?? HALF_LENGTH;
    this.collisionRadius = this.type?.dims?.radius ?? CONFIG.traffic.collisionRadius;

    this.maxSpeed = opts.maxSpeed ?? this.type?.maxSpeed ?? 90;
    this.speed = Math.min(opts.speed ?? 45, this.maxSpeed);
    this.targetSpeed = opts.targetSpeed ?? this.maxSpeed;

    this.headingIndex = opts.headingIndex ?? 0;
    this.state = 'cruise'; // 'cruise' | 'stopped'
    this.throttle = 0;
    this.brake = 0;
    this.cruiseDistance = 0;
    this.spawnAge = 0;

    // Tile-waypoint navigation state.
    this.targetTile = null; // {x, y} tile we are currently driving toward
    this._stuckTimer = 0;
    this._yieldTimer = 0;
    this._recoveryCooldown = 0;
    this._offRoadTimer = 0;
    this._tilesSinceDecision = 0; // decision cooldown (tiles) — prevents re-deciding inside one junction; 0 at spawn so a fresh car never turns on its first tile
    this._turnPath = null; // {apex, exit, phase, entry, exitVec} direct lane-to-lane turn connection at L-junctions
    this._wpAge = 0; // seconds chasing the current waypoint (spin watchdog)
    this.turnCount = 0; // diagnostic: heading changes (used by tests/telemetry)

    // Optional pixel-waypoint route (manager/API compatibility; unused by
    // the free-roaming traffic spawner, which uses tile navigation).
    this.route = [];
    this.routeIndex = 0;
    this.routePending = false;

    const cfg = CONFIG.traffic;
    this.cfg = cfg;
    this.acceleration = this.type?.acceleration ?? cfg.vehicleAcceleration;
    this.stopDeceleration = this.type?.brake ?? cfg.stopDeceleration;
    this.turnRate = this.type?.turnRate ?? cfg.turnRate;
    this.followDistance = cfg.followDistance;
    this.turnLookahead = cfg.turnLookahead;
    this.lookAheadTiles = cfg.lookAheadTiles ?? 5;

    this.knockX = 0;
    this.knockY = 0;
    this.damage = 0; // 0..100; smoke >35, disabled at 100

    this._initTargetTile(world);
  }

  /**
   * Reset a pooled vehicle for reuse at a validated spawn spot. Clears all
   * navigation/AI/collision state so a recycled car behaves exactly like a
   * freshly constructed one (object pooling — VehicleSpawnManager).
   */
  resetForSpawn(world, { x, y, angle = 0, headingIndex = 0, speed = 45, type = null, maxSpeed, targetSpeed } = {}) {
    this.world = world;
    this.x = x;
    this.y = y;
    this.angle = angle;
    this.headingIndex = headingIndex;

    this.type = type;
    this.typeId = type ? type.id : 'generic';
    this.mass = type?.mass ?? 1;
    this.halfWidth = type?.dims?.hw ?? HALF_WIDTH;
    this.halfLength = type?.dims?.hl ?? HALF_LENGTH;
    this.collisionRadius = type?.dims?.radius ?? CONFIG.traffic.collisionRadius;
    this.isPolice = false;

    this.maxSpeed = maxSpeed ?? type?.maxSpeed ?? 90;
    this.speed = Math.min(speed, this.maxSpeed);
    this.targetSpeed = targetSpeed ?? this.maxSpeed;
    this.state = 'cruise';
    this.throttle = 0;
    this.brake = 0;
    this.cruiseDistance = 0;
    this.spawnAge = 0;
    this.playerControlled = false; // Phase 7 possession: AI must skip this frame
    this.parkedByPlayer = false;
    this._parkedOwned = false; // Phase 10 pooled reuse must forget ownership parking
    this._storageId = null;
    this._upgrades = null;
    this.hazards = false; // Phase 13 pooled reuse must forget breakdown blinkers
    this._exploded = false; // Phase 16 pooled reuse starts un-detonated
    this._parkedOwned = false; // Phase 10: parked owned vehicle awaiting its owner
    this._storageId = null;
    this._upgrades = null;

    this.targetTile = null;
    this._stuckTimer = 0;
    this._yieldTimer = 0;
    this._recoveryCooldown = 0;
    this._offRoadTimer = 0;
    this._tilesSinceDecision = 0;
    this._turnPath = null;
    this._wpAge = 0;
    this.turnCount = 0;

    this.route = [];
    this.routeIndex = 0;
    this.routePending = false;

    const cfg = CONFIG.traffic;
    this.cfg = cfg;
    this.acceleration = type?.acceleration ?? cfg.vehicleAcceleration;
    this.stopDeceleration = type?.brake ?? cfg.stopDeceleration;
    this.turnRate = type?.turnRate ?? cfg.turnRate;
    this.followDistance = cfg.followDistance;
    this.turnLookahead = cfg.turnLookahead;
    this.lookAheadTiles = cfg.lookAheadTiles ?? 5;

    this.knockX = 0;
    this.knockY = 0;
    this.damage = 0;

    this._initTargetTile(world);
    return this;
  }

  /* -------------------------------------------------------------- helpers */

  get forwardVec() {
    return HEADING_VEC[this.headingIndex];
  }

  get forwardX() {
    return Math.sin(this.angle);
  }

  get forwardY() {
    return -Math.cos(this.angle);
  }

  get comingFrom() {
    return (this.headingIndex + 2) % 4;
  }

  /** Current navigation target in pixels (debug/telemetry only). */
  get debugWaypoint() {
    if (!this.targetTile || !this.world) return null;
    return this.laneWaypoint(this.world, this.targetTile.x, this.targetTile.y, this.headingIndex);
  }

  tileAtPixel(world, px = this.x, py = this.y) {
    const ts = world.tileSize;
    return { tx: Math.floor(px / ts), ty: Math.floor(py / ts) };
  }

  isRoadTile(world, tx, ty) {
    if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return false;
    if (world.tileAt(tx, ty) !== TileType.ROAD) return false;
    const ts = world.tileSize;
    return !world.isSolidAtPixel((tx + 0.5) * ts, (ty + 0.5) * ts);
  }

  /**
   * The single correct lane tile for heading hi, starting from tile (tx,ty):
   * shift leftwards across the road width while the sideways tile is road
   * AND the road continues ahead from that sideways tile. Result: on any
   * road, northbound traffic always uses the west column, southbound the
   * east column, eastbound the north row, westbound the south row —
   * one lane per direction, matching real left-hand traffic flow.
   * Starts from the given tile (tx,ty); caller should pass the arrived/junction
   * tile for normal operation, or the car's current tile for post-turn correction.
   */
  laneTileFor(world, tx, ty, hi) {
    let cx = tx;
    let cy = ty;
    const r = LEFT_VEC[hi];
    const f = HEADING_VEC[hi];
    for (let i = 0; i < 3; i++) {
      const nx = cx + r.x;
      const ny = cy + r.y;
      if (!this.isRoadTile(world, nx, ny)) break;
      if (!this.isRoadTile(world, nx + f.x, ny + f.y)) break;
      // Must also have road BEHIND it (along -heading): otherwise it's a tile
      // of the crossing road at a junction, not a lane of this road — shifting
      // onto it pulled cars sideways across junctions (wide semi-circle turns).
      if (!this.isRoadTile(world, nx - f.x, ny - f.y)) break;
      // And at least one of 2-ahead/2-behind along the heading must be road:
      // at a 3-wide junction the crossing arm's middle tiles pass the 1-tile
      // tests but have NO road 2 tiles either way along the heading (the arm
      // is only 2-3 tiles wide there) — shifting onto them sent straight-
      // through cars looping up the arm in a semi-circle. A real lane of this
      // road continues at least 2 tiles in one direction (both, except near
      // a T-junction/road end where one side legitimately ends).
      if (
        !this.isRoadTile(world, nx + f.x * 2, ny + f.y * 2) &&
        !this.isRoadTile(world, nx - f.x * 2, ny - f.y * 2)
      ) break;
      cx = nx;
      cy = ny;
    }
    return { x: cx, y: cy };
  }

  /** Lane waypoint (pixel position) for driving into tile (tx,ty) on heading hi. */
  laneWaypoint(world, tx, ty, hi) {
    const ts = world.tileSize;
    const t = this.laneTileFor(world, tx, ty, hi);
    const r = LEFT_VEC[hi];
    return {
      x: (t.x + 0.5) * ts + r.x * LANE_OFFSET,
      y: (t.y + 0.5) * ts + r.y * LANE_OFFSET,
    };
  }

  /**
   * Direct lane-to-lane turn connection for a 90° heading change inside a
   * generated intersection rect. Returns { apex, exit } pixel points:
   *  - apex: entry-lane × exit-lane intersection tile centre (the single
   *    corner point both lanes share — LHT: exit lane is the rect-edge
   *    column/row on the exit heading's left side);
   *  - exit: 2 tiles past the apex along the exit heading, inside the
   *    exit lane (the outgoing lane's entry point).
   * Steering apex → exit is one smooth curve staying in-lane throughout.
   * Returns null for parallel/reverse changes or outside any rect (those
   * keep the plain tile-waypoint behaviour). The car is on the entry lane
   * at `arrived`, so the entry-lane coordinate comes from that tile.
   */
  _rectTurnPoints(world, arrived, entryHi, exitHi) {
    const entryVec = HEADING_VEC[entryHi];
    const exitVec = HEADING_VEC[exitHi];
    // Perpendicular only (no straight-through, no U-turn loops).
    if (entryVec.x * exitVec.x + entryVec.y * exitVec.y !== 0) return null;
    if (!Array.isArray(world.intersections)) return null;
    const rect = world.intersections.find((r) =>
      arrived.x >= r.x && arrived.x < r.x + r.w && arrived.y >= r.y && arrived.y < r.y + r.h);
    if (!rect) return null;
    const ts = world.tileSize;
    let apexTx;
    let apexTy;
    if (entryVec.y === 0) {
      // Horizontal entry: exit lane is a column (S = eastmost, N = westmost).
      apexTx = exitHi === 2 ? rect.x + rect.w - 1 : rect.x;
      apexTy = arrived.y; // target tiles are {x, y}
    } else {
      // Vertical entry: exit lane is a row (E = northmost, W = southmost).
      apexTy = exitHi === 1 ? rect.y : rect.y + rect.h - 1;
      apexTx = arrived.x;
    }
    return {
      apex: { x: (apexTx + 0.5) * ts, y: (apexTy + 0.5) * ts },
      exit: { x: (apexTx + exitVec.x * 2 + 0.5) * ts, y: (apexTy + exitVec.y * 2 + 0.5) * ts },
    };
  }

  _initTargetTile(world) {
    const { tx, ty } = this.tileAtPixel(world);
    const v = HEADING_VEC[this.headingIndex];
    const ahead = { x: tx + v.x, y: ty + v.y };
    this.targetTile = this.isRoadTile(world, ahead.x, ahead.y)
      ? ahead
      : { x: tx, y: ty };
  }

  /** All headings from tile (tx,ty) whose neighbour is a usable road tile. */
  exitsAt(world, tx, ty) {
    const exits = [];
    for (let hi = 0; hi < 4; hi++) {
      const v = HEADING_VEC[hi];
      if (this.isRoadTile(world, tx + v.x, ty + v.y)) exits.push(hi);
    }
    return exits;
  }

  /**
   * True when tile (tx,ty) is a genuine decision point: inside a generated
   * intersection rect, the road ahead ends, or a perpendicular road runs
   * at least 2 tiles from here. (A single neighbouring road tile sideways
   * is NOT a junction — on a 2-tile-wide road that is just the other lane.)
   */
  isDecisionTile(world, tx, ty) {
    if (Array.isArray(world.intersections)) {
      for (const r of world.intersections) {
        if (tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h) return true;
      }
    }
    const fwd = HEADING_VEC[this.headingIndex];
    if (!this.isRoadTile(world, tx + fwd.x, ty + fwd.y)) return true; // road ends / corner
    for (const hi of [(this.headingIndex + 1) % 4, (this.headingIndex + 3) % 4]) {
      const v = HEADING_VEC[hi];
      // Require THREE consecutive road tiles to the side: on a 3-tile-wide
      // main road the first two sideways tiles are just its own width, so
      // a 2-tile test made every main-road tile a "junction" and cars
      // turned constantly. Real junctions are also covered above by the
      // generated intersection rects and the road-ends check.
      if (
        this.isRoadTile(world, tx + v.x, ty + v.y) &&
        this.isRoadTile(world, tx + v.x * 2, ty + v.y * 2) &&
        this.isRoadTile(world, tx + v.x * 3, ty + v.y * 3)
      ) {
        return true; // a real side road branches here
      }
    }
    return false;
  }

  /**
   * Choose the next heading upon arriving at tile (tx,ty).
   * Reverse (U-turn) is excluded at junctions — only used at genuine dead
   * ends (no yellow centre-crossing U-turn loops at junctions).
   * Turns need 1 clear road tile ahead (the adjacent lane tile is not a turn).
   * Weighted random among straight/right/left at real junctions.
   */
  chooseNextHeading(world, tx, ty) {
    const reverse = (this.headingIndex + 2) % 4;
    let exits = [];
    for (let hi = 0; hi < 4; hi++) {
      if (hi === reverse) continue;
      const v = HEADING_VEC[hi];
      if (!this.isRoadTile(world, tx + v.x, ty + v.y)) continue;
      // Side turns need a second clear tile — otherwise it's just the
      // neighbouring lane of the same road, not a turn.
      // Use 1-tile check: on 3-wide roads the adjacent lane is 1 tile over,
      // on 2-wide roads it's also 1 tile, so a 1-tile check correctly
      // distinguishes turns from lane changes while allowing turns on all road widths.
      if (hi !== this.headingIndex && !this.isRoadTile(world, tx + v.x, ty + v.y)) continue;
      exits.push(hi);
    }
    if (exits.length === 0) {
      const back = this.exitsAt(world, tx, ty);
      return back.length > 0 ? back[0] : this.headingIndex; // dead end: U-turn if possible
    }
    // Bugfix (rail-band trap): on the railway corridor rows, vehicles may
    // only travel north/south through crossings. Allowing E/W exits at
    // crossing tiles sent cars onto the tracks, where lane logic has no
    // road to follow and they froze (signal-held) for up to a minute.
    const railRow = world.rail && world.rail.rowTy;
    if (Number.isFinite(railRow) && (ty === railRow || ty === railRow + 1)) {
      const nsOnly = exits.filter((hi) => hi === 0 || hi === 2);
      if (nsOnly.length > 0) exits = nsOnly;
    }
    if (exits.length === 1) return exits[0];
    const right = (this.headingIndex + 1) % 4;
    const left = (this.headingIndex + 3) % 4;
    // exits already includes reverse when the road back is clear; weight it low.
    const allExits = exits;
    const weights = allExits.map((hi) => {
      if (hi === this.headingIndex) return 60; // mostly go straight
      if (hi === right) return 25;
      if (hi === left) return 15;
      if (hi === reverse) return 5; // U-turn rare but allowed at junctions
      return 5;
    });
    let total = weights.reduce((a, b) => a + b, 0);
    let roll = Math.random() * total;
    for (let i = 0; i < allExits.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return allExits[i];
    }
    return exits[exits.length - 1];
  }

  /** Nearest usable road tile to the car (off-road recovery). */
  nearestRoadTile(world) {
    const { tx, ty } = this.tileAtPixel(world);
    for (let r = 0; r <= 5; r++) {
      let best = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = tx + dx;
          const ny = ty + dy;
          if (!this.isRoadTile(world, nx, ny)) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            best = { x: nx, y: ny };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /** True if the car footprint at (px,py,angle) overlaps any solid tile. */
  footprintBlocked(world, px, py, angle = this.angle) {
    const fx = Math.sin(angle);
    const fy = -Math.cos(angle);
    const rx = Math.cos(angle);
    const ry = Math.sin(angle);
    const pts = [
      [px, py],
      [px + fx * this.halfLength + rx * this.halfWidth, py + fy * this.halfLength + ry * this.halfWidth],
      [px + fx * this.halfLength - rx * this.halfWidth, py + fy * this.halfLength - ry * this.halfWidth],
      [px - fx * this.halfLength + rx * this.halfWidth, py - fy * this.halfLength + ry * this.halfWidth],
      [px - fx * this.halfLength - rx * this.halfWidth, py - fy * this.halfLength - ry * this.halfWidth],
    ];
    for (const [sx, sy] of pts) {
      if (world.isSolidAtPixel(sx, sy)) return true;
    }
    return false;
  }

  /* ------------------------------------------------- legacy compatibility */

  /** Kept for API compatibility: 1-tile straight-ahead road test. */
  canContinueStraight(world) {
    const { tx, ty } = this.tileAtPixel(world);
    const v = HEADING_VEC[this.headingIndex];
    return this.isRoadTile(world, tx + v.x, ty + v.y);
  }

  canContinueStraightNTiles(world, n = this.lookAheadTiles) {
    const { tx, ty } = this.tileAtPixel(world);
    const v = HEADING_VEC[this.headingIndex];
    for (let i = 1; i <= n; i++) {
      if (!this.isRoadTile(world, tx + v.x * i, ty + v.y * i)) return false;
    }
    return true;
  }

  /**
   * Head-on handling: brake only, never shove positions (lanes separate traffic).
   * Only yield when the opposing vehicle is actually in my forward corridor
   * (ahead of me, small lateral offset) — NOT merely nearby. Braking for any
   * opposing car within 80px starved junction approaches to a standstill,
   * because at a busy junction there is always opposing traffic that close,
   * even when safely passing in the adjacent lane (32px away).
   */
  avoidOppositeDirection(other) {
    if (!other || other === this) return false;
    const diff = Math.abs(wrapAngle(this.angle - other.angle));
    if (diff < Math.PI - 0.35) return false;
    const fx = Math.sin(this.angle);
    const fy = -Math.cos(this.angle);
    const rx = Math.cos(this.angle);
    const ry = Math.sin(this.angle);
    const dx = other.x - this.x;
    const dy = other.y - this.y;
    const fwd = dx * fx + dy * fy;
    const lat = Math.abs(dx * rx + dy * ry);
    if (fwd > 0 && fwd < 70 && lat < 16) this._yieldTimer = Math.max(this._yieldTimer, 0.4);
    return false;
  }

  /* ------------------------------------------------- routes */

  setRoute(waypoints) {
    this.route = Array.isArray(waypoints) ? waypoints : [];
    this.routeIndex = 0;
    this.routePending = false;
  }

  hasReachedDestination() {
    if (this.route.length === 0) return true;
    if (this.routeIndex >= this.route.length) return true;
    const wp = this.route[this.route.length - 1];
    return Math.hypot(wp.x - this.x, wp.y - this.y) < 16;
  }

  clearRoute() {
    this.route = [];
    this.routeIndex = 0;
    this.routePending = false;
    this._initTargetTile(this.world);
  }

  checkStuck() {
    return this._stuckTimer > 2.5;
  }

  _recordStuckCheck() {
    /* Stuck detection is internal now (position-based); kept for compatibility. */
  }

  /* ---------------------------------------------------------------- update */

  /**
   * @param {number} dt seconds
   * @param {object} world
   * @param {number} leaderSpeed speed cap from the nearest car ahead in the
   *   same lane (computed by the manager), or -1 when there is no leader.
   */
  update(dt, world, leaderSpeed = -1) {
    // Bugfix (defense in depth): a detonated vehicle is a wreck and must
    // never drive, regardless of which manager calls update(). Managers
    // also skip speed integration for wrecks; this guard covers every
    // caller (military path previously missed it entirely).
    if ((this.damage || 0) >= 100) { this.speed = 0; this.throttle = 0; this.brake = 1; return; }
    const cfg = this.cfg;
    if (!Number.isFinite(dt) || dt <= 0) dt = 1 / 60;
    this.spawnAge += dt;
    if (this._yieldTimer > 0) this._yieldTimer -= dt;
    if (this._recoveryCooldown > 0) this._recoveryCooldown -= dt;

    /* ---- decide the current target point ------------------------------ */
    let wp = null;
    const usingRoute = this.route.length > 0 && this.routeIndex < this.route.length;

    if (usingRoute) {
      // Bugfix (pursuit off-road circling): the sustained-off-road recovery
      // below only ran in free-drive mode, so a routed vehicle (e.g. a
      // pursuing cruiser replanned mid-turn) could circle on sidewalks
      // indefinitely — pure-pursuit's rolling target never converges from
      // a parallel sidewalk. After >0.75s off-road, HOLD on the nearest
      // remaining waypoint (no advance) until the centre is on road again;
      // brief corner clips (<0.75s) follow the route normally.
      const rt = this.tileAtPixel(world);
      const routeCentreIsRoad = this.isRoadTile(world, rt.tx, rt.ty);
      this._offRoadTimer = routeCentreIsRoad ? 0 : this._offRoadTimer + dt;
      if (routeCentreIsRoad) this._routeHold = false;
      else if (this._offRoadTimer > 0.75) this._routeHold = true;
      if (this._routeHold) {
        let best = this.routeIndex;
        let bd = Infinity;
        for (let k = this.routeIndex; k < this.route.length; k++) {
          const p = this.route[k];
          const d = (p.x - this.x) * (p.x - this.x) + (p.y - this.y) * (p.y - this.y);
          if (d < bd) { bd = d; best = k; }
        }
        wp = this.route[best];
      } else {
        wp = this.route[this.routeIndex];
        const arriveRadius = wp.corner ? 5 : ROUTE_ARRIVE_RADIUS;
        const prevWp = this.route[this.routeIndex - 1] || { x: this.x, y: this.y };
        const sdx = wp.x - prevWp.x;
        const sdy = wp.y - prevWp.y;
        const sl = Math.hypot(sdx, sdy) || 1;
        const passed =
          (this.x - wp.x) * (sdx / sl) + (this.y - wp.y) * (sdy / sl) > 0;
        if (Math.hypot(wp.x - this.x, wp.y - this.y) < arriveRadius || passed) {
          this.routeIndex += 1;
          if (this.routeIndex >= this.route.length) {
            this.route = [];
            this.routePending = false;
            this._initTargetTile(world);
            wp = null;
          } else {
            wp = this.route[this.routeIndex];
          }
        }
      }
    }

    if (!wp) {
      const { tx, ty } = this.tileAtPixel(world);
      const centreIsRoad = this.isRoadTile(world, tx, ty);

      // Off-road recovery: only after being off-road for a sustained
      // period, so brief corner-arc clips across a pavement don't hijack
      // the car's current junction manoeuvre.
      this._offRoadTimer = centreIsRoad ? 0 : this._offRoadTimer + dt;
      if (!centreIsRoad && this._offRoadTimer > 0.75 && this._recoveryCooldown <= 0) {
        const road = this.nearestRoadTile(world);
        if (road) {
          this.targetTile = road;
          const dx = (road.x + 0.5) * world.tileSize - this.x;
          const dy = (road.y + 0.5) * world.tileSize - this.y;
          this.headingIndex =
            Math.abs(dx) > Math.abs(dy)
              ? dx >= 0
                ? 1
                : 3
              : dy >= 0
                ? 2
                : 0;
          this._recoveryCooldown = 1.5;
        }
      }

      if (!this.targetTile) this._initTargetTile(world);
      wp = this.laneWaypoint(world, this.targetTile.x, this.targetTile.y, this.headingIndex);

      // Arrived at a tile waypoint. Only make a heading *decision* at a
      // genuine junction (or road end), and at most once every 3 tiles —
      // deciding on every tile (and on every tile inside one junction)
      // is what made cars spin in circles at intersections.
      // Arrival also counts when the car has *passed* the waypoint plane
      // (forward distance < 0 with small lateral offset) — otherwise a
      // car that passes wide would circle forever trying to reach a
      // point now behind it, inside its own turning circle.
      this._wpAge += dt;
      const toWpX = wp.x - this.x;
      const toWpY = wp.y - this.y;
      const hv = HEADING_VEC[this.headingIndex];
      const rv = RIGHT_VEC[this.headingIndex];
      const fwdDist = toWpX * hv.x + toWpY * hv.y;
      const latDist = Math.abs(toWpX * rv.x + toWpY * rv.y);
      const passedWaypoint = fwdDist < -4 && latDist < 44;
      const wpExpired = this._wpAge > 2.5 && this.speed > 20; // moving but never arriving = circling
      if (Math.hypot(toWpX, toWpY) < ARRIVE_RADIUS || passedWaypoint || wpExpired) {
        this._wpAge = 0;
        const arrived = this.targetTile;
        this._tilesSinceDecision += 1;
        const fwd = HEADING_VEC[this.headingIndex];
        const straightOk = this.isRoadTile(world, arrived.x + fwd.x, arrived.y + fwd.y);
        const mustDecide = !straightOk;
        const mayDecide =
          this._tilesSinceDecision >= 3 && this.isDecisionTile(world, arrived.x, arrived.y);
        if (mustDecide || mayDecide) {
          const oldHi = this.headingIndex;
          let nextHi = this.chooseNextHeading(world, arrived.x, arrived.y);
          this._turnPath = null;
          if (nextHi !== oldHi) {
            // Direct lane-to-lane turn connection (90° changes in a rect):
            // steer entry lane -> lane-intersection apex -> exit lane entry
            // as ONE curve, in-lane throughout, no far-corner sub-nodes.
            const tp = this._rectTurnPoints(world, arrived, oldHi, nextHi);
            if (tp) {
              const entryVec = HEADING_VEC[oldHi];
              const apexAheadPx = (tp.apex.x - this.x) * entryVec.x + (tp.apex.y - this.y) * entryVec.y;
              if (apexAheadPx < -6) {
                // LATE decision: the lane-intersection apex is already
                // behind the car. Turning here heads down the wrong-lane
                // column first, then cuts back across (stair-step zig-zag).
                // If straight-through is available, miss the turn cleanly
                // and take it at the next junction instead. If the road
                // ends straight ahead (mustDecide), connect directly to
                // the exit-lane entry point — still one curve, in-lane.
                if (straightOk) {
                  nextHi = oldHi;
                } else {
                  this._turnPath = { ...tp, phase: 'exit', entry: { ...entryVec }, exitVec: { ...HEADING_VEC[nextHi] } };
                }
              } else if (this.halfLength <= 23) {
                // Apex ahead: one clean turn path. Long vehicles (hl>23)
                // skip this — tight apex rotation sweeps their rear over
                // the inside pavement; their wider baseline arc is proven.
                this._turnPath = { ...tp, phase: 'apex', entry: { ...entryVec }, exitVec: { ...HEADING_VEC[nextHi] } };
              }
            }
          }
          if (nextHi !== oldHi) {
            this.turnCount += 1;
          }
          this.headingIndex = nextHi;
          this._tilesSinceDecision = 0;
        }
        const v = HEADING_VEC[this.headingIndex];
        const nextTile = { x: arrived.x + v.x, y: arrived.y + v.y };
        this.targetTile = this.isRoadTile(world, nextTile.x, nextTile.y)
          ? nextTile
          : arrived;
        wp = this.laneWaypoint(world, this.targetTile.x, this.targetTile.y, this.headingIndex);
      }
    }

    /* ---- steering ------------------------------------------------------ */
    // Direct lane-to-lane turn connection (see decision block): while a
    // _turnPath is active it replaces the tile waypoint entirely — apex
    // first (when ahead), then the exit-lane entry point — one smooth
    // curve, in-lane throughout, no far-corner/wrong-lane sub-nodes.
    if (usingRoute && this._turnPath) this._turnPath = null;
    if (!usingRoute && this._turnPath) {
      const tp = this._turnPath;
      if (tp.phase === 'apex') {
        const dApex = Math.hypot(tp.apex.x - this.x, tp.apex.y - this.y);
        const passedApex = (tp.apex.x - this.x) * tp.entry.x + (tp.apex.y - this.y) * tp.entry.y < 0;
        if (dApex < 10 || passedApex) tp.phase = 'exit';
        else wp = { x: tp.apex.x, y: tp.apex.y };
      }
      if (tp.phase === 'exit') {
        const dExit = Math.hypot(tp.exit.x - this.x, tp.exit.y - this.y);
        const passedExit = (tp.exit.x - this.x) * tp.exitVec.x + (tp.exit.y - this.y) * tp.exitVec.y < 0;
        // Lateral distance to the exit lane line: don't hand back to tile
        // nav while still displaced sideways from the exit lane (that
        // re-aims at a stale lane point behind the car and loops back).
        const lateralExit = Math.abs(
          (tp.exit.x - this.x) * tp.exitVec.y - (tp.exit.y - this.y) * tp.exitVec.x);
        if (dExit < 12 || (passedExit && lateralExit < 24)) this._turnPath = null;
        else wp = { x: tp.exit.x, y: tp.exit.y };
      }
    }
    // Aim a little beyond the tile waypoint along the current heading
    // (when the road continues that way) so the car tracks smoothly and
    // doesn't overshoot/loop when the target passes abeam during a turn.
    // Skipped while a turn connection is active (extending past its aim
    // point re-widens the turn).
    if (!usingRoute && !this._turnPath && this.targetTile) {
      const hvL = HEADING_VEC[this.headingIndex];
      if (this.isRoadTile(world, this.targetTile.x + hvL.x, this.targetTile.y + hvL.y)) {
        // Post-heading-change lookahead was 34px: with the aim point that
        // far past the corner tile, pure-pursuit cuts a wide diagonal arc
        // across the junction (the "huge turn" for a simple 90°). 14px —
        // the same as straight driving — keeps the arc tight to the lane
        // corner; the spin watchdog (wpExpired) still guards looping.
        const look = 14;
        wp = { x: wp.x + hvL.x * look, y: wp.y + hvL.y * look };
      }
    }
    const desiredAngle = Math.atan2(wp.x - this.x, -(wp.y - this.y));
    const angleDiff = wrapAngle(desiredAngle - this.angle);
    const yawStep = clamp(angleDiff, -this.turnRate * dt, this.turnRate * dt);
    this.angle = wrapAngle(this.angle + yawStep);
    const remainingDiff = Math.abs(wrapAngle(desiredAngle - this.angle));

    /* ---- speed ---------------------------------------------------------- */
    let desired = this.targetSpeed;
    // Slow down for turns so the car follows the lane arc instead of
    // cutting across the inside pavement/building corner. On tile
    // navigation the floor is 0.5: slower than that long vehicles pivot
    // almost on the spot at the junction edge and their corners sweep
    // the pavement outside (measured map-wide in the junction audit).
    // Route mode (police) keeps the deeper 0.3 floor plus its own
    // corner-braking below — measured: 0.5 made pursuit cornering wider.
    const turnFloor = usingRoute ? 0.3 : 0.5;
    const turnScale = clamp(1 - (remainingDiff / (Math.PI / 2)) * 0.7, turnFloor, 1);
    desired *= turnScale;
    // Brake *before* a flagged route corner, not once already past the apex.
    if (usingRoute) {
      for (let k = this.routeIndex; k < Math.min(this.route.length, this.routeIndex + 4); k++) {
        const p = this.route[k];
        if (!p.corner) continue;
        const d = Math.hypot(p.x - this.x, p.y - this.y);
        if (d < 150) desired = Math.min(desired, 70 + d * 1.5);
        break;
      }
    }
    if (leaderSpeed >= 0) desired = Math.min(desired, leaderSpeed);
    if (this._yieldTimer > 0) desired = Math.min(desired, this.speed * 0.4);
    // No exits at all (boxed in): stop rather than drive into a wall.
    const here = this.tileAtPixel(world);
    if (this.exitsAt(world, here.tx, here.ty).length === 0) desired = 0;

    this.throttle = desired > this.speed + 0.05 ? 1 : 0;
    this.brake = desired < this.speed - 0.05 ? 1 : 0;
    if (this.throttle) {
      this.speed = Math.min(desired, this.speed + this.acceleration * dt);
    } else if (this.brake) {
      this.speed = Math.max(desired, this.speed - this.stopDeceleration * dt);
    } else {
      this.speed = desired;
    }

    /* ---- move (axis-separated, solid-checked) --------------------------- */
    const fx = Math.sin(this.angle);
    const fy = -Math.cos(this.angle);
    const mx = fx * this.speed * dt;
    const my = fy * this.speed * dt;
    let moved = 0;
    if (this.speed > 0) {
      if (!this.footprintBlocked(world, this.x + mx, this.y + my)) {
        this.x += mx;
        this.y += my;
        moved = Math.hypot(mx, my);
      } else if (!this.footprintBlocked(world, this.x + mx, this.y)) {
        this.x += mx;
        moved = Math.abs(mx);
      } else if (!this.footprintBlocked(world, this.x, this.y + my)) {
        this.y += my;
        moved = Math.abs(my);
      }
    }
    this.cruiseDistance += moved;

    /* ---- stuck detection & recovery ------------------------------------- */
    const wantsToMove = desired > 12;
    if (wantsToMove && moved < this.speed * dt * 0.25) {
      this._stuckTimer += dt;
    } else {
      this._stuckTimer = Math.max(0, this._stuckTimer - dt * 2);
    }
    if (this._stuckTimer > 2.5) {
      this._stuckTimer = 0;
      // Turn around: aim back the way we came (if that road exists),
      // otherwise re-plan to the nearest road tile.
      const reverse = (this.headingIndex + 2) % 4;
      const { tx, ty } = this.tileAtPixel(world);
      const rv = HEADING_VEC[reverse];
      if (this.isRoadTile(world, tx + rv.x, ty + rv.y)) {
        this.headingIndex = reverse;
        this.targetTile = { x: tx + rv.x, y: ty + rv.y };
      } else {
        const road = this.nearestRoadTile(world);
        if (road) this.targetTile = road;
      }
      this.speed = Math.min(this.speed, 25);
    }

    this.state = this.speed < 1 && desired < 1 ? 'stopped' : 'cruise';
  }

  /* ---------------------------------------------------------- player hit */

  collideWithPlayer(player) {
    const cfg = this.cfg;
    if (!player || !player.physics) return false;
    const dx = player.x - this.x;
    const dy = player.y - this.y;
    const dist = Math.hypot(dx, dy);
    const sum = (this.collisionRadius ?? cfg.collisionRadius) + cfg.playerCollisionRadius;
    if (dist >= sum || dist === 0) return false;

    const nx = dx / dist;
    const ny = dy / dist;
    const overlap = sum - dist;
    const mass = clamp(this.mass, 0.6, 3);

    // Who is actually moving into whom? Compare closing speeds along the
    // contact normal (n points from the car toward the player).
    const pvx = (player.forwardX ?? 0) * player.speed;
    const pvy = (player.forwardY ?? 0) * player.speed;
    const cvx = Math.sin(this.angle) * this.speed;
    const cvy = -Math.cos(this.angle) * this.speed;
    const carInto = cvx * nx + cvy * ny; // >0: civilian closing on player
    const playerInto = -(pvx * nx + pvy * ny); // >0: player closing on car

    // Civilian ran into a slow/parked player: stop the car, keep the player
    // anchored, so idling at a light is not a roller-coaster (and no wanted
    // level is earned for being rear-ended).
    if (carInto > playerInto + 5) {
      this.damage = Math.min(100, (this.damage || 0) + clamp(carInto * 0.18, 0, 20));
      const bx = this.x - nx * overlap * 0.9;
      const by = this.y - ny * overlap * 0.9;
      const clear = this.world && !this.world.isSolidAtPixel(bx, by);
      if (clear) {
        this.x = bx;
        this.y = by;
      }
      this.speed = 0;
      if (Math.abs(player.speed) >= 5) {
        player.physics.x += nx * overlap * 0.03;
        player.physics.y += ny * overlap * 0.03;
      }
      return true;
    }

    // Heavy vehicles (trucks, vans) shove the player harder and absorb more
    // of the impact; light sports cars give way.
    const share = mass / (mass + 1.1);
    player.physics.x += nx * overlap * (0.55 + share * 0.9);
    player.physics.y += ny * overlap * (0.55 + share * 0.9);

    const closing = (pvx - cvx) * nx + (pvy - cvy) * ny; // <0 = coming together
    const impulse = clamp(-closing * 0.5, 0, 120) * (1.1 / (1.1 + mass));
    // Collision damage (Phase 5): heavier vehicles absorb more.
    this.damage = Math.min(100, (this.damage || 0) + clamp(-closing * 0.22, 0, 22) * (1.1 / (1.1 + mass)));
    this.speed = Math.max(0, this.speed - impulse * 0.3 * mass);
    player.physics.speed = Math.max(0, player.speed - impulse * 0.45);
    return true;
  }
}

/** Global counter for vehicle IDs. */
TrafficVehicle.nextId = 1;
