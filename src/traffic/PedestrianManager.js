import { TileType, Zone } from '../world/tileTypes.js';
import { zoneAtTile } from '../world/districts.js';
import {
  NPC_APPEARANCE_COUNT, NPC_FIRST_NAMES, NPC_ROLES, PERSONALITIES,
  PERSONALITY_NAMES, activityFor, pedDensityFactor, getAmbientLine,
  npcSpriteKey,
} from '../npcs/NpcCatalog.js';
import { MAIN_NPCS, resolveHomeSpot, profileTraits } from '../ai/npcProfiles.js';

/** The five named main-NPC sheets (Maya/Arjun/Sofia/Tomas/Diego.png) are
 *  reserved for the API-chat mains ONLY: ambient pedestrians never spawn
 *  with their appearances or names, so a main NPC's face is never
 *  duplicated by a random background ped. */
const MAIN_APPEARANCES = new Set(MAIN_NPCS.map((p) => p.appearance));
const AMBIENT_APPEARANCES = Array.from({ length: NPC_APPEARANCE_COUNT }, (_, i) => i)
  .filter((i) => !MAIN_APPEARANCES.has(i));
const AMBIENT_FIRST_NAMES = NPC_FIRST_NAMES.filter(
  (n) => !MAIN_NPCS.some((p) => p.name === n) && n !== 'Tomás',
);

/**
 * PedestrianManager — sidewalk NPC population (Phase 5 core, Phase 6
 * intelligence layer in World Completion).
 *
 * Core (preserved): pooled pedestrians walk the tile network of walkable
 * surfaces (sidewalks, plazas, park paths, boardwalk/sand) around the
 * player and sidestep approaching vehicles.
 *
 * Phase 6 adds, without replacing that core:
 *  - identities: appearance sprite (36 sliced sheets), name, role,
 *    personality traits (friendliness/caution/boldness)
 *  - behaviour states: walking, standing, waiting, crossing, talking,
 *    travelling, reacting, returning-to-routine
 *  - road crossings at curb tiles (boldness-gated, vehicle-checked)
 *  - daily routines from the existing TimeOfDayManager clock (no new
 *    time system): commute / work / leisure / home anchors
 *  - per-NPC memory: player sightings, threats fled, conversations,
 *    wrecks noticed
 *  - context reactions: chat near a stopped player car, hurry past
 *    police chases, pause to look at fresh wrecks
 *  - population shaped by district + hour via NpcCatalog density table
 *
 * Rendering is sprite-based in renderer.js (procedural fallback kept).
 * Conversation lines are local data; the line provider is the seam where
 * a future optional AI conversation service can plug in.
 */

const WALKABLE = new Set([
  TileType.SIDEWALK,
  TileType.PLAZA,
  TileType.PARK_PATH,
  TileType.SAND,
  TileType.WOOD,
]);

export const NpcState = Object.freeze({
  WALKING: 'walking',
  STANDING: 'standing',
  WAITING: 'waiting',
  CROSSING: 'crossing',
  TALKING: 'talking',
  TRAVELLING: 'travelling',
  REACTING: 'reacting',
  RETURNING: 'returning',
  BLOCKED_BY_VEHICLE: 'blocked_by_vehicle',
  RIDING: 'riding', // Classic Expansion: seated passenger inside a vehicle (hidden)
});
/** How long (s) an NPC taunts the player before detouring. */
export const BLOCKED_TAUNT_DURATION = 1.3;
/** How long (s) the blocked state persists before re-checking. */
export const BLOCKED_RECHECK_DELAY = 0.4;
/** Minimum forward-progress stall time (s) before considering blocked. */
const BLOCKED_STALL_THRESHOLD = 0.35;

const ZONE_KEYS = ['default', 'downtown', 'residential', 'industrial', 'entertainment', 'park', 'beach'];
const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];

/**
 * Waypoint arrival radius (px). Must stay strictly larger than the largest
 * per-frame step a ped can take: max spawn speed 54 * max speedMul 2.5
 * (reacting) * max dt 0.05 (Game clamps dt) = 6.75px. 10px gives margin and
 * lets peds cut corners slightly instead of overshooting a node, reversing,
 * and orbiting it. The arrival test also takes max(radius, step) so it can
 * never be outrun at larger test dt either.
 */
export const PED_ARRIVAL_RADIUS_PX = 10;
/** Heading turn rate (rad/s) for shortest-arc facing interpolation. */
export const PED_TURN_RATE = 11;

export class PedestrianManager {
  constructor(world, { max = 42 } = {}) {
    this.world = world;
    this.max = max;
    this.active = [];
    this._pool = [];
    this.stats = { spawned: 0, recycled: 0, crossings: 0, conversations: 0, reactions: 0 };
    this.desiredCount = max;
    // Phase A1: the five named main NPCs exist from boot at their home
    // spots (never recycled off-screen; see ensureMainNpcs).
    this.ensureMainNpcs();
  }

  get vehicles() {
    return this.active;
  }

  get count() {
    return this.active.length;
  }

  /** Snapshot of current state occupancy (dashboard/debug/tests). */
  stateCounts() {
    const counts = {};
    for (const ped of this.active) counts[ped.state] = (counts[ped.state] || 0) + 1;
    return counts;
  }

  _walkable(tx, ty) {
    const w = this.world;
    if (tx < 1 || ty < 1 || tx >= w.width - 1 || ty >= w.height - 1) return false;
    if (!WALKABLE.has(w.tileAt(tx, ty))) return false;
    const ts = w.tileSize;
    return !w.isSolidAtPixel((tx + 0.5) * ts, (ty + 0.5) * ts);
  }

  _isRoad(tx, ty) {
    const w = this.world;
    if (tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return false;
    return w.tileAt(tx, ty) === TileType.ROAD;
  }

  _zoneKeyAt(tx, ty) {
    const zone = zoneAtTile(tx, ty, this.world.width, this.world.height);
    return ZONE_KEYS[zone] || 'default';
  }

  _findWalkableNear(tx, ty, radius) {
    for (let i = 0; i < 16; i++) {
      const nx = tx + Math.round((Math.random() * 2 - 1) * radius);
      const ny = ty + Math.round((Math.random() * 2 - 1) * radius);
      if (this._walkable(nx, ny)) return { tx: nx, ty: ny };
    }
    return { tx, ty };
  }

  _acquire() {
    return this._pool.pop() || {
      x: 0, y: 0, tx: 0, ty: 0, prevTx: -1, prevTy: -1,
      angle: 0, speed: 40, variant: 0, bobPhase: 0, moving: false,
      // Phase 6 identity + behaviour (fully reset on every spawn).
      appearance: 0, spriteKey: null, name: '', role: 'resident',
      personality: 'calm', friendliness: 0.5, caution: 0.5, boldness: 0.5,
      state: NpcState.WALKING, stateT: 0, prevState: NpcState.WALKING,
      destTile: null, destKey: '', path: null, pathI: 0, walkTarget: null, crossWaitT: 0,
      crossDir: null, crossSteps: 0, line: null,
      walkCycle: 0, age: 0, talkCooldown: 0, decideT: 0,
      memory: null,
      // Classic Expansion passenger flag (taxi/bus): exempt from recycling.
      isPassenger: false, _rideVehicle: null,
      // Phase A1: named main NPC (Maya/Arjun/Sofia/Tomas/Diego). Fixed
      // home area, never recycled, handled by the AI panel flow (A3+)
      // instead of the generic ambient-conversation block.
      isMainNpc: false, npcId: null, mainProfile: null, aiMood: null, aiEmote: null,
      // Blocked-vehicle avoidance (Phase 6).
      _blockedStallT: 0,
      _blockedVehicle: null,
      _blockedT: 0,
      _stallAnchorD: Infinity,
    };
  }

  _release(ped) {
    this._pool.push(ped);
    this.stats.recycled++;
  }

  _resetIdentity(ped, tx, ty) {
    ped.appearance = AMBIENT_APPEARANCES[Math.floor(Math.random() * AMBIENT_APPEARANCES.length)];
    ped.spriteKey = npcSpriteKey(ped.appearance);
    ped._img = null; // renderer sprite cache (invalidated on reuse)
    ped._imgKey = null;
    ped.name = AMBIENT_FIRST_NAMES[Math.floor(Math.random() * AMBIENT_FIRST_NAMES.length)];
    ped.role = NPC_ROLES[ped.appearance % NPC_ROLES.length];
    ped.personality = PERSONALITY_NAMES[Math.floor(Math.random() * PERSONALITY_NAMES.length)];
    const traits = PERSONALITIES[ped.personality];
    ped.friendliness = traits.friendliness;
    ped.caution = traits.caution;
    ped.boldness = traits.boldness;
    ped.state = NpcState.WALKING;
    ped.stateT = 0;
    ped.prevState = NpcState.WALKING;
    ped.destTile = null;
    ped.destKey = '';
    ped.path = null;
    ped.pathI = 0;
    ped.walkTarget = null;
    ped.crossWaitT = 0;
    ped.crossDir = null;
    ped.crossSteps = 0;
    ped.line = null;
    ped.isPassenger = false;
    ped._rideVehicle = null;
    ped.isMainNpc = false;
    ped.npcId = null;
    ped.mainProfile = null;
    ped.aiMood = null;
    ped.aiEmote = null;
    ped.walkCycle = Math.random() * 40;
    ped.age = 0;
    ped.talkCooldown = Math.random() * 6;
    ped.decideT = 1 + Math.random() * 2;
    ped.memory = {
      homeTile: { tx, ty },
      workTile: this._findWalkableNear(tx, ty, 55),
      sawPlayerAt: -1e9,
      threatCount: 0,
      lastThreatAt: -1e9,
      conversations: 0,
      wreckSeenId: -1,
      pathFailures: 0,
    };
  }

  _nextTile(ped) {
    const options = [];
    for (const [dx, dy] of DIRS) {
      const nx = ped.tx + dx;
      const ny = ped.ty + dy;
      if (nx === ped.prevTx && ny === ped.prevTy) continue;
      if (this._walkable(nx, ny)) options.push({ x: nx, y: ny, dx, dy });
    }
    if (!options.length) {
      if (this._walkable(ped.prevTx, ped.prevTy)) return { x: ped.prevTx, y: ped.prevTy };
      return null;
    }
    const straight = options.filter((o) => Math.abs(o.dx - Math.round(Math.sin(ped.angle))) + Math.abs(o.dy - Math.round(-Math.cos(ped.angle))) === 0);
    if (straight.length && Math.random() < 0.55) return straight[0];
    return options[Math.floor(Math.random() * options.length)];
  }

  /** Greedy tile step toward a destination (routine travel). */
  _tileToward(ped, dest) {
    let best = null;
    let bestScore = Infinity;
    for (const [dx, dy] of DIRS) {
      const nx = ped.tx + dx;
      const ny = ped.ty + dy;
      if (!this._walkable(nx, ny)) continue;
      const d = Math.hypot(dest.tx - nx, dest.ty - ny);
      const backtrackPenalty = (nx === ped.prevTx && ny === ped.prevTy) ? 2.5 : 0;
      const score = d + backtrackPenalty + Math.random() * (1.2 - ped.boldness);
      if (score < bestScore) { bestScore = score; best = { x: nx, y: ny, tx: nx, ty: ny }; }
    }
    if (best) return best;
    if (this._walkable(ped.prevTx, ped.prevTy)) return { x: ped.prevTx, y: ped.prevTy, tx: ped.prevTx, ty: ped.prevTy };
    return null;
  }

  /** Path cost of a tile for A*: sidewalk 1, road crossing 8, else Infinity. */
  _pathCost(tx, ty) {
    if (this._walkable(tx, ty)) return 1;
    if (this._isRoad(tx, ty)) return 8; // streets between sidewalk islands
    return Infinity;
  }

  /**
   * A* for routine trips (bounded expansions). Walkable tiles cost 1 and
   * road tiles cost 8, so routes stay on sidewalks and only cross streets
   * when the destination sits on another sidewalk island. Returns
   * [{tx,ty}...] excluding the start, including the goal, or null when
   * the goal is unwalkable/unreachable within the expansion budget.
   */
  _findPath(startTx, startTy, goal) {
    if (!goal || !this._walkable(goal.tx, goal.ty)) return null;
    if (startTx === goal.tx && startTy === goal.ty) return [];
    const key = (x, y) => `${x},${y}`;
    // Binary heap over f-score (paths can span whole blocks; a linear-scan
    // open list would make the expansion budget too slow to raise).
    const open = [{ tx: startTx, ty: startTy, g: 0, f: 0, parent: null }];
    const heapPush = (n) => {
      open.push(n);
      let i = open.length - 1;
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (open[parent].f <= open[i].f) break;
        [open[parent], open[i]] = [open[i], open[parent]];
        i = parent;
      }
    };
    const heapPop = () => {
      const top = open[0];
      const last = open.pop();
      if (open.length) {
        open[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1, r = l + 1;
          let m = i;
          if (l < open.length && open[l].f < open[m].f) m = l;
          if (r < open.length && open[r].f < open[m].f) m = r;
          if (m === i) break;
          [open[m], open[i]] = [open[i], open[m]];
          i = m;
        }
      }
      return top;
    };
    const best = new Map([[key(startTx, startTy), 0]]);
    const closed = new Set();
    let expansions = 0;
    while (open.length && expansions < 6000) {
      const node = heapPop();
      const nk = key(node.tx, node.ty);
      if (closed.has(nk)) continue;
      closed.add(nk);
      expansions++;
      if (node.tx === goal.tx && node.ty === goal.ty) {
        const path = [];
        for (let n = node; n && n.parent; n = n.parent) path.push({ tx: n.tx, ty: n.ty });
        return path.reverse();
      }
      for (const [dx, dy] of DIRS) {
        const nx = node.tx + dx;
        const ny = node.ty + dy;
        const cost = this._pathCost(nx, ny);
        if (!Number.isFinite(cost)) continue;
        const g = node.g + cost;
        const k = key(nx, ny);
        if (best.has(k) && best.get(k) <= g) continue;
        best.set(k, g);
        const h = Math.abs(goal.tx - nx) + Math.abs(goal.ty - ny);
        heapPush({ tx: nx, ty: ny, g, f: g + h, parent: node });
      }
    }
    return null;
  }

  /**
   * Signal check for starting a crossing: at a signalized junction the ped
   * may only step off the curb while traffic parallel to their walking
   * direction has green (the pedestrian phase). Unsignalized crossings
   * fall back to vehicle-checking only.
   */
  _signalAllowsCrossing(tx, ty, dx, dy, lights, t) {
    if (!lights || typeof lights.controllerAtTile !== 'function') return true;
    let controller = null;
    outer:
    for (let r = 0; r <= 4; r++) {
      for (let y = ty - r; y <= ty + r; y++) {
        for (let x = tx - r; x <= tx + r; x++) {
          controller = lights.controllerAtTile(x, y);
          if (controller) break outer;
        }
      }
      if (controller) break;
    }
    if (!controller) return true;
    const heading = dx !== 0 ? 1 : 0; // EW (1) when walking east/west, NS (0) otherwise
    return lights.stateForHeading(controller, heading, t || 0) === 'green';
  }

  /** Straight road crossing candidate from the ped's tile, or null. */
  _crossingCandidate(ped) {
    for (const [dx, dy] of DIRS) {
      const firstRoad = { tx: ped.tx + dx, ty: ped.ty + dy };
      if (!this._isRoad(firstRoad.tx, firstRoad.ty)) continue;
      let x = ped.tx, y = ped.ty, steps = 0;
      while (steps < 5) {
        x += dx; y += dy; steps++;
        if (this._walkable(x, y)) return { dx, dy, steps };
        if (!this._isRoad(x, y)) break;
      }
    }
    return null;
  }

  _vehicleNearPoint(x, y, vehicles, radius) {
    const r2 = radius * radius;
    for (const v of vehicles) {
      if (!v || !Number.isFinite(v.x)) continue;
      const dx = v.x - x;
      const dy = v.y - y;
      if (dx * dx + dy * dy < r2) return v;
    }
    return null;
  }

  _setState(ped, state, duration = 0) {
    if (ped.state !== NpcState.REACTING) ped.prevState = ped.state;
    ped.state = state;
    ped.stateT = duration;
    if (state !== NpcState.TALKING) ped.line = null;
  }

  /**
   * Turn ped.angle toward the direction (dx, dy) along the SHORTEST arc.
   * Angle convention (shared with the renderer): angle = atan2(dx, -dy),
   * velocity = (sin(angle), -cos(angle)). The delta is normalized into
   * [-PI, PI] via atan2(sin, cos) before applying the turn rate, so a turn
   * across the ±PI boundary rotates a few degrees instead of spinning a
   * full 360°. `instant` snaps (wreck gawking, turning to talk) — the snap
   * target from atan2 is already normalized, so it cannot wrap either.
   * The stored angle is re-normalized to [-PI, PI] every call.
   */
  _faceToward(ped, dx, dy, dt, instant = false) {
    const targetAngle = Math.atan2(dx, -dy);
    if (instant || !(dt > 0)) {
      ped.angle = targetAngle;
      return;
    }
    const diff = Math.atan2(
      Math.sin(targetAngle - ped.angle),
      Math.cos(targetAngle - ped.angle));
    const maxTurn = PED_TURN_RATE * dt;
    const turn = Math.max(-maxTurn, Math.min(maxTurn, diff));
    ped.angle = Math.atan2(Math.sin(ped.angle + turn), Math.cos(ped.angle + turn));
  }

  /** Routine decision tick: pick the next activity from hour + zone. */
  _decide(ped, hour, context = {}) {
    ped.decideT = 2 + Math.random() * 3;
    const zoneKey = this._zoneKeyAt(ped.tx, ped.ty);
    const activity = activityFor(hour, zoneKey);
    // Road crossing is a boldness-gated opportunity from any idle/walk state,
    // and at signalized junctions it additionally needs the walk phase.
    if (Math.random() < 0.05 + ped.boldness * 0.22) {
      const cand = this._crossingCandidate(ped);
      if (cand && this._signalAllowsCrossing(
        ped.tx, ped.ty, cand.dx, cand.dy, context.lights, context.simTime)) {
        ped.crossDir = cand;
        ped.crossSteps = 0;
        ped.crossWaitT = 0;
        this._setState(ped, NpcState.CROSSING);
        return;
      }
    }
    if (activity === 'commute' || activity === 'work') {
      const dest = ped.memory.workTile;
      if (Math.hypot(dest.tx - ped.tx, dest.ty - ped.ty) > 3) {
        ped.destTile = dest;
        ped.destKey = `work:${dest.tx},${dest.ty}`;
        ped.path = null;
        ped.pathI = 0;
        this._setState(ped, NpcState.TRAVELLING);
        return;
      }
    }
    if (activity === 'home') {
      const dest = ped.memory.homeTile;
      const d = Math.hypot(dest.tx - ped.tx, dest.ty - ped.ty);
      if (d > 3 && d <= 45) {
        ped.destTile = dest;
        ped.destKey = `home:${dest.tx},${dest.ty}`;
        ped.path = null;
        ped.pathI = 0;
        this._setState(ped, NpcState.RETURNING);
        return;
      }
    }
    // Leisure / errand / arrived: walk a while, then idle.
    if (Math.random() < 0.25 + ped.caution * 0.2) {
      this._setState(ped, NpcState.STANDING, 1.5 + Math.random() * 3);
    } else {
      this._setState(ped, NpcState.WALKING);
    }
  }

  _spawnNear(centre) {
    const ts = this.world.tileSize;
    for (let attempt = 0; attempt < 24; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = 180 + Math.random() * 670;
      const tx = Math.floor((centre.x + Math.cos(ang) * dist) / ts);
      const ty = Math.floor((centre.y + Math.sin(ang) * dist) / ts);
      if (!this._walkable(tx, ty)) continue;
      const ped = this._acquire();
      ped.tx = tx;
      ped.ty = ty;
      ped.prevTx = -1;
      ped.prevTy = -1;
      ped.x = (tx + 0.5) * ts + (Math.random() * 2 - 1) * 6;
      ped.y = (ty + 0.5) * ts + (Math.random() * 2 - 1) * 6;
      ped.speed = 30 + Math.random() * 24;
      ped.variant = Math.floor(Math.random() * 100000);
      ped.angle = Math.random() * Math.PI * 2;
      this._resetIdentity(ped, tx, ty);
      this.active.push(ped);
      this.stats.spawned++;
      return true;
    }
    return false;
  }

  /* ------------------------------------------------- Phase A1 main NPCs --- */

  /** Deterministic expanding-ring search for a genuinely walkable tile. */
  _walkableRing(tx, ty, maxR = 12) {
    for (let r = 0; r <= maxR; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this._walkable(tx + dx, ty + dy)) return { tx: tx + dx, ty: ty + dy };
        }
      }
    }
    return null;
  }

  /**
   * Spawn one named main NPC at its resolved home spot (hospital
   * entrance, garage forecourt, …). Home/work anchors stay local so the
   * existing activityFor() routine keeps them in their home area.
   */
  _spawnMainNpc(profile) {
    const ts = this.world.tileSize;
    const spot = resolveHomeSpot(this.world, profile);
    const tile = this._walkableRing(spot.tx, spot.ty, 14)
      || this._walkableRing(Math.floor(this.world.width / 2), Math.floor(this.world.height / 2), 20);
    if (!tile) return false;
    const ped = this._acquire();
    ped.tx = tile.tx;
    ped.ty = tile.ty;
    ped.prevTx = -1;
    ped.prevTy = -1;
    ped.x = (tile.tx + 0.5) * ts;
    ped.y = (tile.ty + 0.5) * ts;
    ped.speed = 32;
    ped.variant = Math.floor(Math.random() * 100000);
    ped.angle = Math.random() * Math.PI * 2;
    this._resetIdentity(ped, tile.tx, tile.ty);
    // Identity override: the named main NPC for this appearance sheet.
    ped.appearance = profile.appearance;
    ped.spriteKey = npcSpriteKey(profile.appearance);
    ped._img = null;
    ped._imgKey = null;
    ped.name = profile.name;
    ped.role = NPC_ROLES[profile.appearance % NPC_ROLES.length];
    ped.personality = profile.personality;
    const traits = profileTraits(profile);
    ped.friendliness = traits.friendliness;
    ped.caution = traits.caution;
    ped.boldness = traits.boldness;
    ped.isMainNpc = true;
    ped.npcId = profile.id;
    ped.mainProfile = profile;
    ped.aiMood = null;
    ped.aiEmote = null;
    ped.memory.homeTile = { tx: tile.tx, ty: tile.ty };
    ped.memory.workTile = this._walkableRing(tile.tx, tile.ty, 10) || { tx: tile.tx, ty: tile.ty };
    ped.memory.homeLabel = spot.label;
    this._setState(ped, NpcState.WALKING);
    this.active.push(ped);
    this.stats.spawned++;
    return true;
  }

  /** Ensure every named main NPC exists exactly once. Idempotent. */
  ensureMainNpcs() {
    for (const profile of MAIN_NPCS) {
      if (!this.active.some((p) => p.isMainNpc && p.npcId === profile.id)) {
        this._spawnMainNpc(profile);
      }
    }
  }

  /** Active main-NPC pedestrians (AI panel / proximity / minimap). */
  mainNpcs() {
    return this.active.filter((p) => p.isMainNpc);
  }

  /** Minimap markers for the mains: [{ npcId, name, x, y }]. */
  mainNpcMarkers() {
    return this.mainNpcs().map((p) => ({ npcId: p.npcId, name: p.name, x: p.x, y: p.y }));
  }

  /* ------------------------------------------------- Classic Expansion passengers --- */

  /** Spawn a waiting passenger at the walkable tile nearest (x,y). Returns ped or null. */
  spawnPassengerAt(x, y) {
    const ts = this.world.tileSize;
    const cx = Math.floor(x / ts);
    const cy = Math.floor(y / ts);
    // Deterministic expanding-ring search for genuinely walkable ground —
    // pickups sit on road tiles, so a bounded random probe that "falls
    // back" to the road centre could strand the passenger in traffic.
    let tile = null;
    for (let r = 0; r <= 8 && !tile; r++) {
      for (let dy = -r; dy <= r && !tile; dy++) {
        for (let dx = -r; dx <= r && !tile; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this._walkable(cx + dx, cy + dy)) tile = { tx: cx + dx, ty: cy + dy };
        }
      }
    }
    if (!tile) return null;
    const ped = this._acquire();
    ped.tx = tile.tx; ped.ty = tile.ty;
    ped.prevTx = -1; ped.prevTy = -1;
    ped.x = (tile.tx + 0.5) * ts;
    ped.y = (tile.ty + 0.5) * ts;
    ped.speed = 34;
    ped.variant = Math.floor(Math.random() * 100000);
    ped.angle = Math.random() * Math.PI * 2;
    this._resetIdentity(ped, tile.tx, tile.ty);
    ped.isPassenger = true;
    this._setState(ped, NpcState.STANDING, 3);
    this.active.push(ped);
    this.stats.spawned++;
    return ped;
  }

  /** Seat a passenger inside a vehicle: hidden + synced until dropped. */
  boardPassenger(ped, vehicle) {
    if (!ped) return false;
    ped.state = NpcState.RIDING;
    ped.prevState = NpcState.RIDING;
    ped.stateT = 0;
    ped.moving = false;
    ped._rideVehicle = vehicle || null;
    return true;
  }

  /** Put a riding/waiting passenger back on the ground near (x,y) and resume life. */
  dropPassenger(ped, x, y) {
    if (!ped) return;
    const ts = this.world.tileSize;
    const tile = this._findWalkableNear(Math.floor(x / ts), Math.floor(y / ts), 5) || { tx: ped.tx, ty: ped.ty };
    ped.tx = tile.tx; ped.ty = tile.ty;
    ped.prevTx = -1; ped.prevTy = -1;
    ped.x = (tile.tx + 0.5) * ts;
    ped.y = (tile.ty + 0.5) * ts;
    ped.isPassenger = false;
    ped._rideVehicle = null;
    ped.memory.homeTile = { tx: tile.tx, ty: tile.ty };
    this._setState(ped, NpcState.WALKING);
  }

  /** Remove a passenger from the world entirely (mission failed cleanup). */
  releasePassenger(ped) {
    if (!ped) return;
    const i = this.active.indexOf(ped);
    if (i >= 0) this.active.splice(i, 1);
    ped.isPassenger = false;
    ped._rideVehicle = null;
    this._release(ped);
  }

  /**
   * @param {object} [context] optional world context from Game:
   *   { hour, wantedLevel, playerSpeed, isNight } — defaults keep the
   *   Phase 5 signature (dt, centre, vehicles) fully compatible.
   */
  update(dt, centre, vehicles = [], context = {}) {
    if (!centre) return this.active;
    this.ensureMainNpcs(); // Phase A1: mains are permanent residents
    const hour = Number.isFinite(context.hour) ? context.hour : 12;
    // District + time-of-day shaped population target.
    const ts0 = this.world.tileSize;
    const centreZone = this._zoneKeyAt(
      Math.floor(centre.x / ts0), Math.floor(centre.y / ts0));
    const density = pedDensityFactor(centreZone, hour) * (context.densityScale ?? 1);
    this.desiredCount = Math.max(0, Math.min(this.max, Math.round(this.max * density)));
    while (this.active.length < this.desiredCount) {
      if (!this._spawnNear(centre)) break;
    }
    // Perf: prefilter vehicles once per frame (peds live within 1150px of
    // the centre; threats/wrecks can only matter within ~1300px of it).
    const nearVehicles = [];
    const nearR2 = 1300 * 1300;
    for (const v of vehicles) {
      if (!v || !Number.isFinite(v.x)) continue;
      const dx = v.x - centre.x;
      const dy = v.y - centre.y;
      if (dx * dx + dy * dy < nearR2) nearVehicles.push(v);
    }

    const ts = this.world.tileSize;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const ped = this.active[i];
      // Classic Expansion: a seated passenger just follows their vehicle.
      if (ped.state === NpcState.RIDING) {
        ped.age += dt;
        if (ped._rideVehicle) { ped.x = ped._rideVehicle.x; ped.y = ped._rideVehicle.y; }
        continue;
      }
      ped.age += dt;
      ped.talkCooldown = Math.max(0, ped.talkCooldown - dt);
      const dcx = ped.x - centre.x;
      const dcy = ped.y - centre.y;
      const distToPlayer2 = dcx * dcx + dcy * dcy;
      if (distToPlayer2 > 1150 * 1150 && !ped.isPassenger && !ped.isMainNpc) {
        this.active.splice(i, 1);
        this._release(ped);
        continue;
      }
      // Phase A1: mains are permanent residents of their home area. Far
      // from the player they simply hold position (no per-frame work,
      // no roaming the whole city); near the player they run the full
      // routine behaviour below.
      if (ped.isMainNpc && distToPlayer2 > 1150 * 1150) continue;
      if (distToPlayer2 < 170 * 170) ped.memory.sawPlayerAt = ped.age;

      // --- perception: nearest threatening vehicle + fresh wrecks ----
      let threat = null;
      let threatD2 = 58 * 58;
      for (const v of nearVehicles) {
        if (!v || !Number.isFinite(v.x)) continue;
        // Stationary vehicles are obstacles, not threats: fleeing from a
        // parked car put every nearby ped into REACTING permanently and
        // pre-empted the blocked-by-vehicle taunt/detour below. Only
        // moving vehicles (incl. the PlayerCar facade, via its speed)
        // count as threats.
        if (Math.abs(v.speed || 0) < 12) continue;
        const dx = v.x - ped.x;
        const dy = v.y - ped.y;
        const d2 = dx * dx + dy * dy;
        if (d2 < threatD2) { threatD2 = d2; threat = v; }
      }

      // --- state timers / decisions -----------------------------------
      ped.stateT = Math.max(0, ped.stateT - dt);
      ped.decideT -= dt;
      if (ped.state === NpcState.TALKING && ped.stateT <= 0) {
        ped.talkCooldown = 14 + Math.random() * 16;
        this._setState(ped, NpcState.WALKING);
      } else if (ped.state === NpcState.STANDING && ped.stateT <= 0) {
        // A waiting taxi passenger holds their spot until picked up.
        if (ped.isPassenger) ped.stateT = 3;
        else this._decide(ped, hour, context);
      } else if (ped.state === NpcState.WAITING && ped.stateT <= 0) {
        this._decide(ped, hour, context);
      } else if (ped.decideT <= 0 && !ped.isPassenger && ped.state !== NpcState.CROSSING && ped.state !== NpcState.REACTING &&
                 ped.state !== NpcState.TRAVELLING && ped.state !== NpcState.RETURNING) {
        // Routine trips only re-decide on arrival — never mid-road-crossing.
        this._decide(ped, hour, context);
      }

      // Wreck gawking: pause once per wreck noticed (environmental event).
      if (!threat && ped.state !== NpcState.STANDING && ped.state !== NpcState.CROSSING) {
        for (const v of nearVehicles) {
          if (v && v.damage >= 100 && v.id !== ped.memory.wreckSeenId) {
            const dx = v.x - ped.x, dy = v.y - ped.y;
            if (dx * dx + dy * dy < 130 * 130) {
              ped.memory.wreckSeenId = v.id;
              this._faceToward(ped, dx, dy, dt, true);
              this._setState(ped, NpcState.STANDING, 1.6);
              break;
            }
          }
        }
      }

      // Conversation: friendly ped + idle player nearby. In a car the
      // player must be stopped; on foot (Phase 7) just being near counts.
      const playerOnFoot = !!context.playerOnFoot;
      const playerIdle = playerOnFoot || (context.playerSpeed ?? 999) < 15;
      const talkRadius2 = (playerOnFoot ? 52 : 64) ** 2;
      if (!ped.isMainNpc && ped.state !== NpcState.TALKING && ped.state !== NpcState.CROSSING &&
          ped.state !== NpcState.REACTING && ped.talkCooldown <= 0 &&
          ped.friendliness > 0.45 && playerIdle &&
          distToPlayer2 < talkRadius2 && Math.random() < dt * 0.5) {
        ped.line = getAmbientLine(ped.personality, {
          wantedLevel: context.wantedLevel || 0,
          isNight: context.isNight ?? (hour < 5 || hour >= 22),
          onFoot: playerOnFoot,
        });
        ped.memory.conversations++;
        this.stats.conversations++;
        this._faceToward(ped, centre.x - ped.x, centre.y - ped.y, dt, true);
        this._setState(ped, NpcState.TALKING, 2.5 + Math.random() * 2);
      }

      // --- reactions ----------------------------------------------------
      // Phase A4 mood behaviour (main NPCs only):
      //  - angry: stand firm — face the threat, refuse to flee.
      //  - scared: step away from a too-close player (below, after threats).
      if (threat && ped.isMainNpc && ped.aiMood === 'angry' && ped.state !== NpcState.CROSSING) {
        this._faceToward(ped, threat.x - ped.x, threat.y - ped.y, dt, true);
        this._setState(ped, NpcState.STANDING, 0.4);
      } else if (threat && ped.state !== NpcState.CROSSING) {
        if (ped.state !== NpcState.REACTING) {
          ped.memory.threatCount++;
          ped.memory.lastThreatAt = ped.age;
          this.stats.reactions++;
        }
        this._setState(ped, NpcState.REACTING);
      } else if (ped.state === NpcState.REACTING && !threat) {
        const back = ped.prevState === NpcState.REACTING ? NpcState.WALKING : ped.prevState;
        this._setState(ped, back === NpcState.TALKING ? NpcState.WALKING : back);
      }

      // Phase A4: a scared main NPC steps away from a too-close player
      // (max-distance walkable neighbour), then resumes the normal flow.
      if (ped.isMainNpc && ped.aiMood === 'scared' && !threat
        && ped.state !== NpcState.TALKING && ped.state !== NpcState.CROSSING
        && ped.state !== NpcState.REACTING && distToPlayer2 < 56 * 56) {
        let best = null;
        let bestScore = -Infinity;
        for (const [dx, dy] of DIRS) {
          const nx = ped.tx + dx;
          const ny = ped.ty + dy;
          if (!this._walkable(nx, ny)) continue;
          const score = Math.hypot((nx + 0.5) * ts - centre.x, (ny + 0.5) * ts - centre.y);
          if (score > bestScore) { bestScore = score; best = { x: nx, y: ny, tx: nx, ty: ny }; }
        }
        if (best) {
          ped.walkTarget = best;
          ped.path = null;
          ped.pathI = 0;
          this._setState(ped, NpcState.WALKING);
        }
      }

      // --- blocked-by-vehicle detection & avoidance -------------------
      if (ped.state === NpcState.WALKING) {
        // Blocked detection (fixed): a stationary vehicle directly ahead
        // on the way to the current walkTarget, OR a genuine progress
        // stall toward that target. The old version counted mere
        // distance-from-target (false-checks every 0.35s while walking)
        // and required v.state==='stopped', which the PlayerCar facade
        // never has — your parked car could never trigger it, and the
        // threat-flee above pre-empted it anyway.
        if (!ped._blockedStallT) ped._blockedStallT = 0;
        if (!ped._stallAnchorD) ped._stallAnchorD = Infinity;
        let blockingVehicle = null;
        if (ped.walkTarget) {
          // walkTarget is in TILE coords ({x,y} from _nextTile, or
          // {tx,ty} from the detour) — convert to the pixel target point.
          // Treating tile coords as pixels made the toward-target dot
          // product point backwards and the cone check never fired.
          const wtx = ped.walkTarget.tx ?? ped.walkTarget.x;
          const wty = ped.walkTarget.ty ?? ped.walkTarget.y;
          const dx = (wtx + 0.5) * ts - ped.x;
          const dy = (wty + 0.5) * ts - ped.y;
          const distToTarget = Math.hypot(dx, dy);
          if (distToTarget <= PED_ARRIVAL_RADIUS_PX + 4) {
            ped._blockedStallT = 0;
            ped._stallAnchorD = Infinity;
          } else {
            // Progress stall: <4px gained toward the target in 0.35s.
            if (!Number.isFinite(ped._stallAnchorD)) { ped._stallAnchorD = distToTarget; ped._blockedStallT = 0; }
            ped._blockedStallT += dt;
            const stalled = ped._blockedStallT > BLOCKED_STALL_THRESHOLD && distToTarget > ped._stallAnchorD - 4;
            if (stalled) { ped._stallAnchorD = distToTarget; ped._blockedStallT = 0; }
            // Stationary vehicle ahead, between ped and target?
            const forwardX = Math.sin(ped.angle);
            const forwardY = -Math.cos(ped.angle);
            const rightX = Math.cos(ped.angle);
            const rightY = Math.sin(ped.angle);
            for (const v of nearVehicles) {
              if (!v || !Number.isFinite(v.x)) continue;
              if (Math.abs(v.speed || 0) >= 3) continue; // stationary only (any facade)
              // While walking to the detour tile we just chose for this
              // vehicle, don't re-trigger on it. (A time cooldown let the
              // ped brush the car on a later re-approach within the window.)
              if (ped._detourTile && ped.walkTarget &&
                  (ped.walkTarget.tx ?? ped.walkTarget.x) === ped._detourTile.tx &&
                  (ped.walkTarget.ty ?? ped.walkTarget.y) === ped._detourTile.ty) continue;
              const dvx = v.x - ped.x;
              const dvy = v.y - ped.y;
              if (dvx * dvx + dvy * dvy >= 64 * 64) continue;
              const fwdDist = dvx * forwardX + dvy * forwardY;
              const latDist = Math.abs(dvx * rightX + dvy * rightY);
              if (fwdDist <= 4 || fwdDist >= 48 || latDist >= 32) continue;
              // Vehicle must lie roughly toward the walk target.
              const toward = (dvx * dx + dvy * dy) / (Math.hypot(dvx, dvy) * distToTarget || 1);
              if (toward < 0.6) continue;
              // Trigger on sighting ahead, or on a genuine stall nearby.
              if (fwdDist < 44 || stalled) { blockingVehicle = v; break; }
            }
          }
        }
        if (blockingVehicle) {
          ped._blockedVehicle = blockingVehicle;
          ped._blockedT = 0;
          ped._blockedStallT = 0;
          ped._stallAnchorD = Infinity;
          this._setState(ped, NpcState.BLOCKED_BY_VEHICLE);
        }
      } else if (ped.state === NpcState.BLOCKED_BY_VEHICLE) {
        // Taunt phase: pause briefly, then detour.
        if (!ped._blockedVehicle || !Number.isFinite(ped._blockedVehicle.x)) {
          ped._blockedVehicle = null;
          ped.line = null;
          this._setState(ped, NpcState.WALKING);
        }
        if (!ped._blockedT) ped._blockedT = 0;
        ped._blockedT += dt;

        // Phase 1: pause ~1.3s then display taunt bubble.
        if (ped._blockedVehicle && ped._blockedT < BLOCKED_TAUNT_DURATION) {
          // Slowly turn toward the blocking vehicle.
          const bx = ped._blockedVehicle.x - ped.x;
          const by = ped._blockedVehicle.y - ped.y;
          this._faceToward(ped, bx, by, dt, true);
          // Display taunt after a short into-the-state delay.
          if (ped._blockedT > 0.2 && ped.line === null) {
            const taunts = [
              "Watch where you park!",
              "Move it, buddy!",
              "Are you serious?!",
              "Nice parking, genius!",
              "Hey! Some of us have places to be!",
              "Real clever, parking right in the middle!",
            ];
            ped.line = taunts[Math.floor(Math.random() * taunts.length)];
          }
          // Continue holding this state; the outer update loop will move
          // to the next pedestrian via the for-loop decrement, not a return.
          // No 'return' here — fall through after the if block.
        }

        // Phase 2: detour around the car (only after taunt duration).
        if (ped._blockedT >= BLOCKED_TAUNT_DURATION) {
          const car = ped._blockedVehicle;
          const ts = this.world.tileSize;
          // Heading currently faces the car (phase 1). Detour sideways
          // from the ped by car half-width + body clearance, stepping out
          // until a walkable tile is found on either side.
          const fwdX = Math.sin(ped.angle);
          const fwdY = -Math.cos(ped.angle);
          const rightX = Math.cos(ped.angle);
          const rightY = Math.sin(ped.angle);
          const carGone = !car || !Number.isFinite(car.x) || Math.hypot(car.x - ped.x, car.y - ped.y) > 220;
          if (!carGone) {
            const baseOff = (car.halfWidth ?? 12) + 34;
            // Deterministic side-constrained tile search: the snapped tile
            // must lie on the chosen side of the ped->car axis and PAST
            // the car (not merely beside it — a beside-only target let
            // the random walker drift back the way it came).
            // _findWalkableNear's random snap could jump across the car,
            // re-triggering blocked in a loop.
            const findSideTile = (cx, cy, side) => {
              const ctx0 = Math.floor(cx / ts);
              const cty0 = Math.floor(cy / ts);
              let best = null;
              let bestD = Infinity;
              for (let dy = -3; dy <= 3; dy++) {
                for (let dx = -3; dx <= 3; dx++) {
                  const tx = ctx0 + dx;
                  const ty = cty0 + dy;
                  if (!this._walkable(tx, ty)) continue;
                  const pcx = (tx + 0.5) * ts;
                  const pcy = (ty + 0.5) * ts;
                  const sideDot = ((pcx - ped.x) * rightX + (pcy - ped.y) * rightY) * side;
                  if (sideDot < 10) continue;
                  const longDot = (pcx - car.x) * fwdX + (pcy - car.y) * fwdY;
                  if (longDot < 12 || longDot > 92) continue;
                  // Keep clear of the car's flank, not just its centre line.
                  const latDot = Math.abs((pcx - car.x) * rightX + (pcy - car.y) * rightY);
                  if (latDot < (car.halfWidth ?? 12) + 16) continue;
                  const d = Math.hypot(pcx - cx, pcy - cy);
                  if (d < bestD) { bestD = d; best = { tx, ty }; }
                }
              }
              return best;
            };
            let placed = false;
            for (const side of [-1, 1]) {
              if (placed) break;
              for (let extra = 0; extra <= 48 && !placed; extra += 12) {
                const off = baseOff + extra;
                const beyond = 52 + extra;
                const tx = car.x + rightX * side * off + fwdX * beyond;
                const ty = car.y + rightY * side * off + fwdY * beyond;
                const near = findSideTile(tx, ty, side);
                if (near) {
                  ped.walkTarget = { x: (near.tx + 0.5) * ts, y: (near.ty + 0.5) * ts, tx: near.tx, ty: near.ty };
                  ped._detourTile = { tx: near.tx, ty: near.ty };
                  placed = true;
                }
              }
            }
            if (!placed) { ped.walkTarget = null; ped._detourTile = null; } // let the walking branch re-pick
          }

          ped._blockedStallT = 0;
          ped._blockedT = 0;
          ped._stallAnchorD = Infinity;
          ped._blockedVehicle = null;
          ped.line = null; // clear speech bubble
          this._setState(ped, NpcState.WALKING);
        }
      }

      // --- movement -----------------------------------------------------
      let target = null; // {x,y,tx,ty} pixel target
      let speedMul = 1;
      const tileTarget = (t) => {
        const txi = t.tx ?? t.x;
        const tyi = t.ty ?? t.y;
        return { x: (txi + 0.5) * ts, y: (tyi + 0.5) * ts, tx: txi, ty: tyi };
      };

      if (ped.state === NpcState.REACTING && threat) {
        let best = null;
        let bestScore = -Infinity;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0, 0]]) {
          const nx = ped.tx + dx;
          const ny = ped.ty + dy;
          if ((dx || dy) && !this._walkable(nx, ny)) continue;
          const wx = (nx + 0.5) * ts;
          const wy = (ny + 0.5) * ts;
          const score = Math.hypot(wx - threat.x, wy - threat.y);
          if (score > bestScore) { bestScore = score; best = { x: wx, y: wy, tx: nx, ty: ny }; }
        }
        if (best) {
          target = best;
          speedMul = 1.2 + ped.caution * 0.9 + (threat.isPolice && (context.wantedLevel || 0) >= 2 ? 0.4 : 0);
        }
      } else if (ped.state === NpcState.CROSSING && ped.crossDir) {
        const { dx, dy } = ped.crossDir;
        const nx = ped.tx + dx;
        const ny = ped.ty + dy;
        target = { x: (nx + 0.5) * ts, y: (ny + 0.5) * ts, tx: nx, ty: ny };
        const signalOk = this._signalAllowsCrossing(
          ped.tx, ped.ty, dx, dy, context.lights, context.simTime);
        if (ped.crossSteps === 0) {
          // At the curb: only step off when the lane ahead is clear AND
          // (at signalized junctions) the walk phase is green.
          const aheadX = ped.x + dx * 42;
          const aheadY = ped.y + dy * 42;
          if (!signalOk || this._vehicleNearPoint(aheadX, aheadY, nearVehicles, 58)) {
            target = null; // wait at the curb
            ped.crossWaitT = 0.3;
          } else {
            speedMul = 1.15;
          }
        } else {
          // Committed mid-road: never stop there; hurry if the phase ended.
          speedMul = signalOk ? 1.15 : 1.5;
        }
      } else if (ped.state === NpcState.TRAVELLING || ped.state === NpcState.RETURNING) {
        if (ped.destTile && ped.tx === ped.destTile.tx && ped.ty === ped.destTile.ty) {
          this._setState(ped, NpcState.STANDING, 1 + Math.random() * 2);
        } else if (ped.destTile) {
          if (!ped.path || ped.pathI >= ped.path.length) {
            ped.path = this._findPath(ped.tx, ped.ty, ped.destTile);
            ped.pathI = 0;
            if (!ped.path || !ped.path.length) {
              ped.memory.pathFailures++;
              // Unreachable anchor: re-anchor on the nearest walkable tile
              // instead of wandering forever (never anchor on a road tile).
              const anchor = this._walkable(ped.tx, ped.ty)
                ? { tx: ped.tx, ty: ped.ty }
                : this._findWalkableNear(ped.tx, ped.ty, 6);
              if (ped.state === NpcState.RETURNING) ped.memory.homeTile = anchor;
              else ped.memory.workTile = anchor;
              ped.destTile = null;
              ped.destKey = '';
              this._setState(ped, NpcState.WALKING);
            }
          }
          if (ped.path && ped.pathI < ped.path.length) {
            target = tileTarget(ped.path[ped.pathI]);
          }
        }
      } else if (ped.state === NpcState.WALKING) {
        // Lock the chosen next tile until arrival. Re-picking every frame
        // let a ped mid-tile flip between targets and orbit in place;
        // the lock is released on tile arrival (and on respawn).
        if (!ped.walkTarget || (ped.walkTarget.x === ped.tx && ped.walkTarget.y === ped.ty)) {
          ped.walkTarget = this._nextTile(ped);
        }
        const t = ped.walkTarget;
        if (t) target = tileTarget(t);
        else continue;
      }
      // STANDING / WAITING / TALKING: no target, idle in place.

      if (target) {
        const dx = target.x - ped.x;
        const dy = target.y - ped.y;
        const d = Math.hypot(dx, dy);
        ped.moving = d > 2;
        if (ped.moving) {
          const step = Math.min(d, ped.speed * speedMul * dt);
          ped.x += (dx / d) * step;
          ped.y += (dy / d) * step;
          // Stationary-vehicle footprint push-out: peds must never walk
          // through a parked car even when the taunt cone missed (lagging
          // facing angle on corners). Moving vehicles are handled by the
          // threat-flee above; here we only resolve parked footprints.
          for (const v of nearVehicles) {
            if (!v || !Number.isFinite(v.x) || Math.abs(v.speed || 0) >= 3) continue;
            const hw = (v.halfWidth ?? 12) + 5;
            const hl = (v.halfLength ?? 21) + 5;
            const vx = ped.x - v.x;
            const vy = ped.y - v.y;
            if (Math.abs(vx) > hl + hw || Math.abs(vy) > hl + hw) continue;
            const fx = Math.sin(v.angle || 0);
            const fy = -Math.cos(v.angle || 0);
            const rx = Math.cos(v.angle || 0);
            const ry = Math.sin(v.angle || 0);
            const lat = vx * rx + vy * ry;
            const lon = vx * fx + vy * fy;
            if (Math.abs(lat) >= hw || Math.abs(lon) >= hl) continue;
            const penLat = hw - Math.abs(lat);
            const penLon = hl - Math.abs(lon);
            let nx = ped.x;
            let ny = ped.y;
            if (penLat < penLon) {
              const s = lat >= 0 ? 1 : -1;
              nx = ped.x + rx * s * (penLat + 0.5);
              ny = ped.y + ry * s * (penLat + 0.5);
            } else {
              const s = lon >= 0 ? 1 : -1;
              nx = ped.x + fx * s * (penLon + 0.5);
              ny = ped.y + fy * s * (penLon + 0.5);
            }
            if (!this.world.isSolidAtPixel(nx, ny)) { ped.x = nx; ped.y = ny; }
          }
          ped.walkCycle += step;
          ped.bobPhase += dt * (4 + ped.speed * 0.12) * speedMul;
          // Face travel direction (sprite row selection uses this), turning
          // along the shortest arc instead of snapping across ±PI.
          this._faceToward(ped, dx, dy, dt);
          // Arrival: within the radius OR within one frame's step of the
          // node, whichever is larger — a ped can never overshoot the
          // threshold and spin around the waypoint.
          const arrivalRadius = Math.max(PED_ARRIVAL_RADIUS_PX, ped.speed * speedMul * dt);
          if (d <= arrivalRadius) {
            ped.prevTx = ped.tx;
            ped.prevTy = ped.ty;
            ped.tx = target.tx;
            ped.ty = target.ty;
            ped.walkTarget = null; // next walking step is re-decided from the new tile
            if ((ped.state === NpcState.TRAVELLING || ped.state === NpcState.RETURNING) &&
                ped.path && ped.pathI < ped.path.length) {
              const step = ped.path[ped.pathI];
              if (step.tx === ped.tx && step.ty === ped.ty) ped.pathI++;
            }
            if (ped.state === NpcState.CROSSING) {
              ped.crossSteps++;
              if (this._walkable(ped.tx, ped.ty)) {
                this.stats.crossings++;
                ped.crossDir = null;
                ped.crossSteps = 0;
                this._setState(ped, NpcState.WALKING);
              } else if (ped.crossSteps > 6) {
                // Aborted crossing: head back the way we came.
                ped.crossDir = null;
                ped.crossSteps = 0;
                this._setState(ped, NpcState.RETURNING);
              }
            }
          }
        } else {
          ped.moving = false;
        }
      } else {
        ped.moving = false;
      }
    }
    return this.active;
  }
}
