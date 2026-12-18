import { CONFIG } from '../core/config.js';
import { TileType } from '../world/tileTypes.js';
import { VehicleSpawnDirector } from './VehicleSpawnDirector.js';
import { TrafficSimulation } from './TrafficSimulation.js';
import { TimeOfDayManager } from './TimeOfDayManager.js';
import { TRAFFIC_SPAWN_CONFIG } from './TrafficSpawnConfig.js';
import { pickGroundType } from './vehicleCatalog.js';

/**
 * TrafficManager — civilian traffic facade.
 *
 * Population control (spawning, validation, pooling, cleanup, district
 * density) lives in the VehicleSpawnDirector stack:
 *   VehicleSpawnDirector / VehicleSpawnManager / SpawnPointManager /
 *   SpawnValidator / VehiclePopulationManager / VehicleCleanupManager /
 *   DistrictDensityManager / TrafficSpawnConfig.
 * This class keeps the parts that were already working: same-lane leader
 * following, mass-aware separation safety net, and player collision.
 * Game/test code keeps using `vehicles`, `update(dt, camera, player)`,
 * `collidePlayer(player)` and the `maxVehicles` override exactly as before.
 */

const HEADING_VEC = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];
const RIGHT_VEC = [
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
  { x: 0, y: -1 },
];

class TrafficManager {
  constructor(world, assets, opts = {}) {
    this.world = world;
    this.assets = assets;
    this.cameraRef = null;
    this._playerRef = null; // set every frame via update()/collidePlayer()
    this._capOverride = null; // tests/debug may set maxVehicles directly
    this.wantedLevel = 0; // Game mirrors the wanted level here (density scaling)
    this.stats = { spawned: 0, culled: 0 };

    // Civilian driving brain (IDM following, signals, queues, recovery).
    this.simulation = new TrafficSimulation(world);
    // Lightweight population clock (Phase 5 §4): shapes density only.
    this.clock = new TimeOfDayManager(CONFIG.traffic.timeOfDay || {});
    this._frame = 0;
    this.director = new VehicleSpawnDirector(world, {
      population: opts.population || undefined,
      capProvider: () => this._capOverride,
      conditionProvider: () => this.simulation.getCondition(),
      timeProvider: () => this.clock,
      onSpawn: (v) => {
        this.simulation.attachAI(v); // fresh driver profile per placement
        if (!this.vehicles.includes(v)) this.vehicles.push(v);
      },
      onRecycle: (v) => {
        this.vehicles = this.vehicles.filter((o) => o !== v);
      },
    });
    this.director.districts.timeManager = this.clock;
    this.incidentVehicles = []; // Game wires IncidentManager vehicles here
    this.population = this.director.population;
    this.vehicles = [];
  }

  /** Soft population cap override (compat: tests assign tm.maxVehicles). */
  get maxVehicles() {
    return this._capOverride ?? TRAFFIC_SPAWN_CONFIG.softCap;
  }

  set maxVehicles(v) {
    this._capOverride = Number.isFinite(v) && v > 0 ? v : null;
  }

  /** District density multiplier at a tile (delegates to the density manager). */
  densityFor(tx, ty) {
    return this.director.districts.factorAtTile(tx, ty);
  }

  _isRoad(world, tx, ty) {
    if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return false;
    return world.tileAt(tx, ty) === TileType.ROAD;
  }

  /** Compat: one immediate spawn attempt through the director pipeline. */
  trySpawn() {
    const ok = this.director.attemptSpawn({
      player: this._playerRef,
      camera: this.cameraRef,
      wantedLevel: this.wantedLevel,
    });
    this.vehicles = this.director.civilians();
    this._syncStats();
    return ok;
  }

  /** Cheat: force-spawn a civilian vehicle on the nearest road lane to the player. */
  cheatSpawnNearPlayer(player = this._playerRef) {
    const vehicle = this.director.cheatSpawnNear(player);
    if (vehicle) {
      // Park it: cheat cars wait for the player instead of driving off like
      // regular AI traffic (the player can still enter and drive it).
      vehicle._parkedOwned = true;
      vehicle.speed = 0;
      vehicle.targetSpeed = 0;
      vehicle.state = 'stopped';
      vehicle.brake = 1;
    }
    this._syncStats();
    return vehicle;
  }

  /** Compat: find a validated road spot near the camera without placing. */
  randomRoadSpawn(camera = this.cameraRef) {
    const ctx = { player: this._playerRef, camera, wantedLevel: this.wantedLevel };
    const radii = this.director.points.radiiFor(camera, ctx.player);
    const type = pickGroundType();
    if (!type) return null;
    for (let i = 0; i < this.director.cfg.candidateAttempts; i++) {
      const candidate = this.director.points.nextCandidate({ ...ctx, radii });
      if (!candidate) continue;
      const res = this.director.validator.validate(candidate, {
        type,
        vehicles: this.director.civilians(),
        player: ctx.player,
        camera,
        spawnRadiusPx: radii.spawnR,
      });
      if (res.ok) return res.spot;
    }
    return null;
  }

  _syncStats() {
    this.stats.spawned = this.director.stats.spawned;
    this.stats.culled = this.director.cleanupManager.stats.recycled;
  }

  /** Speed cap from the nearest vehicle ahead in the same lane, or -1. */
  _leaderSpeedFor(v) {
    const cfg = this.cfgCache();
    const f = HEADING_VEC[v.headingIndex];
    const r = RIGHT_VEC[v.headingIndex];
    let bestDist = Infinity;
    let bestSpeed = null;
    const consider = (ox, oy, oangle, ospeed) => {
      const dx = ox - v.x;
      const dy = oy - v.y;
      const forward = dx * f.x + dy * f.y;
      if (forward <= 24 || forward >= cfg.followLookahead) return;
      const lateral = Math.abs(dx * r.x + dy * r.y);
      if (lateral > 24) return;
      // Same direction of travel (angle diff < ~35 degrees).
      let d = Math.abs(oangle - v.angle) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d > 0.6) return;
      if (forward < bestDist) {
        bestDist = forward;
        bestSpeed = ospeed;
      }
    };
    for (const o of this.vehicles) {
      if (o === v) continue;
      consider(o.x, o.y, o.angle, o.speed);
    }
    // The player is a leader too: a parked/slow player in this lane should
    // make AI queue neatly behind instead of ramming and piling up.
    const p = this._playerRef;
    if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) {
      consider(p.x, p.y, p.angle ?? 0, p.speed ?? 0);
    }
    if (bestSpeed === null) return -1;
    if (bestDist < 40) return 0; // bumper-to-bumper: hold position
    return bestSpeed;
  }

  cfgCache() {
    return CONFIG.traffic;
  }

  /** Safety-net separation: never push a car into a solid tile. */
  _separateVehicles() {
    const world = this.world;
    const ts = world.tileSize;
    const fallback = CONFIG.traffic.collisionRadius;
    // Incident wrecks participate as immovable counterparts (damage=100
    // guard below keeps them fixed; grid size then mismatches → all-pairs).
    const vs = this.incidentVehicles && this.incidentVehicles.length
      ? [...this.vehicles, ...this.incidentVehicles]
      : this.vehicles;
    // Phase 5: candidate pairs come from the simulation's spatial grid
    // (falls back to all pairs if the grid is stale/absent).
    const grid = this.simulation ? this.simulation.grid : null;
    const resolvePair = (a, b) => {
        // Phase 7: a player-possessed car is driven by PlayerCar physics —
        // separation must never shove it out of sync; the other car takes
        // the full push instead.
        if (a.playerControlled || b.playerControlled || a._parkedOwned || b._parkedOwned) {
          const self = (a.playerControlled || a._parkedOwned) ? a : b;
          const other = (a.playerControlled || a._parkedOwned) ? b : a;
          const dx = other.x - self.x;
          const dy = other.y - self.y;
          const d = Math.hypot(dx, dy);
          const minDist = (self.collisionRadius ?? fallback) + (other.collisionRadius ?? fallback);
          if (d >= minDist || d === 0 || (other.damage || 0) >= 100) return;
          const nx = dx / d;
          const ny = dy / d;
          const push = (minDist - d) * 0.8;
          const ox = other.x + nx * push;
          const oy = other.y + ny * push;
          // NOTE: `onRoad` is declared further down in this closure and is
          // in the TDZ here — use the manager helper directly.
          if (!world.isSolidAtPixel(ox, oy) && this._isRoad(world, Math.floor(ox / ts), Math.floor(oy / ts))) { other.x = ox; other.y = oy; }
          if (minDist - d > 6) {
            const dmg = Math.min(2.5, (minDist - d - 6) * 0.3);
            other.damage = Math.min(100, (other.damage || 0) + dmg);
            self.damage = Math.min(100, (self.damage || 0) + dmg);
          }
          return;
        }
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const minDist = (a.collisionRadius ?? fallback) + (b.collisionRadius ?? fallback);
        if (d >= minDist || d === 0) return;
        // Mass-weighted split: the lighter vehicle is pushed more.
        const invA = 1 / Math.max(0.5, a.mass ?? 1);
        const invB = 1 / Math.max(0.5, b.mass ?? 1);
        const total = invA + invB;
        const push = (minDist - d) * 0.8;
        // Hard overlaps (not gentle queue contact) cause scrape damage.
        if (minDist - d > 6) {
          const dmg = Math.min(2.5, (minDist - d - 6) * 0.3);
          a.damage = Math.min(100, (a.damage || 0) + dmg);
          b.damage = Math.min(100, (b.damage || 0) + dmg);
        }
        const nx = dx / d;
        const ny = dy / d;
        const ax = a.x - nx * push * (invA / total);
        const ay = a.y - ny * push * (invA / total);
        const bx = b.x + nx * push * (invB / total);
        const by = b.y + ny * push * (invB / total);
        const onRoad = (px, py) =>
          this._isRoad(world, Math.floor(px / ts), Math.floor(py / ts));
        // Never shove a signal-stopped vehicle forward over its stop line:
        // queue compression from behind must not creep the leader into
        // the junction. Such vehicles hold position; the other takes the push.
        const pushedForward = (v, dirx, diry) => {
          const ai = this.simulation ? this.simulation.aiFor(v) : null;
          if (!ai || ai.signalAction !== 'stop') return false;
          const f = HEADING_VEC[v.headingIndex ?? 0];
          return dirx * f.x + diry * f.y > 0;
        };
        if (!world.isSolidAtPixel(ax, ay) && onRoad(ax, ay) && !pushedForward(a, -nx, -ny) && (a.damage || 0) < 100) {
          a.x = ax;
          a.y = ay;
        }
        if (!world.isSolidAtPixel(bx, by) && onRoad(bx, by) && !pushedForward(b, nx, ny) && (b.damage || 0) < 100) {
          b.x = bx;
          b.y = by;
        }
    };
    if (grid && grid.size === vs.length) {
      grid.pairsWithin(64, resolvePair);
    } else {
      for (let i = 0; i < vs.length; i++) {
        for (let j = i + 1; j < vs.length; j++) resolvePair(vs[i], vs[j]);
      }
    }
  }

  update(dt, camera, player) {
    this.cameraRef = camera;
    if (player) this._playerRef = player;
    this.clock.update(dt);
    this._frame = (this._frame || 0) + 1;

    // Central population control: seeding, timed spawn attempts, cleanup.
    this.director.update(dt, {
      player: player || this._playerRef,
      camera,
      wantedLevel: this.wantedLevel,
    });
    this.vehicles = this.director.civilians();
    this._syncStats();

    // Per-vehicle driving decisions (following, signals, junctions).
    this.simulation.update(dt, this.vehicles, {
      player: this._playerRef,
      extraVehicles: this.incidentVehicles || [],
    });

    const vehicles = this.vehicles;
    // Head-on yielding (brake only; lanes keep opposite traffic apart).
    for (let i = 0; i < vehicles.length; i++) {
      if (vehicles[i].playerControlled || vehicles[i]._parkedOwned) continue; // Phase 7/10
      for (let j = i + 1; j < vehicles.length; j++) {
        if (vehicles[j].playerControlled || vehicles[j]._parkedOwned) continue;
        vehicles[i].avoidOppositeDirection(vehicles[j]);
      }
    }
    // Movement with simulation speed caps (IDM following + signals);
    // fall back to the simple same-lane leader rule if a cap is missing.
    // FAR tier: update at 1/3 rate with tripled dt (off-screen, cheap).
    for (const v of vehicles) {
      if (v.playerControlled || v._parkedOwned) continue; // Phase 7/10: possessed sync / parked owned
      if ((v.damage || 0) >= 100) {
        v.speed = 0; // disabled by damage: holds position until recycled
        continue;
      }
      const simCap = this.simulation.capFor(v);
      // Phase 11: weather slows traffic (rain/fog speed factor set by Game).
      const cap = (simCap >= 0 ? simCap : this._leaderSpeedFor(v)) * (this.weatherSpeedFactor ?? 1);
      if (this.simulation.tierFor(v) === 'far') {
        // Near a signalized stop line, step every frame (coarse FAR steps
        // could overshoot the line); deep-far vehicles keep the 1/3 rate.
        const aiFar = this.simulation.aiFor(v);
        const nearSignal = aiFar && aiFar.approach && aiFar.approach.controller && !aiFar.approach.inside;
        if (nearSignal) {
          v.update(dt, this.world, cap);
        } else {
          if ((this._frame + (v.id || 0)) % 3 !== 0) continue;
          v.update(dt * 3, this.world, cap);
        }
      } else {
        v.update(dt, this.world, cap);
      }
    }
    this._separateVehicles();
    return this.vehicles;
  }

  collidePlayer(player) {
    this._playerRef = player;
    let count = 0;
    for (const v of this.vehicles) {
      const ox = v.x;
      const oy = v.y;
      if (v.collideWithPlayer(player)) count++;
      // A vehicle stopped at a signal must not be shoved forward over its
      // stop line by collision resolution (e.g. the player passing
      // through the queue): cancel any forward displacement.
      const ai = this.simulation ? this.simulation.aiFor(v) : null;
      if (ai && ai.signalAction === 'stop' && (v.x !== ox || v.y !== oy)) {
        const f = HEADING_VEC[v.headingIndex ?? 0];
        const fwd = (v.x - ox) * f.x + (v.y - oy) * f.y;
        if (fwd > 0) {
          v.x -= f.x * fwd;
          v.y -= f.y * fwd;
        }
      }
    }
    return count;
  }

  /** Spawn-system debug snapshot (development overlay / tests). */
  getSpawnDebug() {
    return this.director.getDebugStats();
  }

  /** Traffic-simulation debug snapshot (signals, queues, profiles). */
  getSimulationDebug() {
    return this.simulation.debugStats();
  }
}

export { TrafficManager };
