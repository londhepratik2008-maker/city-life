import { CONFIG } from '../core/config.js';
import { TileType, SOLID_TILES } from '../world/tileTypes.js';
import { TrafficVehicle } from '../traffic/trafficVehicle.js';
import { POLICE_TYPES } from '../traffic/vehicleCatalog.js';
import { RoadGraph, headingBetween } from './roadGraph.js';
import { VEHICLE_CATEGORIES, LIFECYCLE } from '../traffic/TrafficSpawnConfig.js';

const HEADING_ANGLES = [0, Math.PI / 2, Math.PI, -Math.PI / 2];
const HEADING_VEC = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

/** Independent police AI states (Phase 4). */
export const PoliceState = {
  PATROL: 'patrol',
  DETECTION: 'detection',
  PURSUIT: 'pursuit',
  SEARCH: 'search',
  DISENGAGEMENT: 'disengagement',
};

/**
 * Police vehicles (Phase 4). Explicit state machine per car:
 *  Patrol -> Detection (player spotted, acquiring) -> Pursuit (A* route to
 *  the player, replanned as they move) -> Search (lost sight: sweep the
 *  last-known area) -> Disengagement (wanted cleared: drive off, despawn).
 * Movement/collision reuse TrafficVehicle (route mode for A* paths, tile
 * navigation for patrol/search wandering), so police follow streets and
 * never cut through buildings. Spawning happens on road tiles at a
 * distance from the player — never on top of them.
 */
export class PoliceManager {
  constructor(world, assets, population = null) {
    this.world = world;
    this.assets = assets;
    // Shared vehicle registry: police register as protected pursuit
    // vehicles so civilian cleanup can never recycle them.
    this.population = population;
    this.cfg = CONFIG.police;
    this.graph = new RoadGraph(world);
    this.records = []; // {vehicle, state, ...}
    this.vehicles = []; // TrafficVehicle list for the renderer
    this._nextId = 100000;
    this._spawnTimer = 0;
    this._anySee = false;
    this._playerRef = null;
    // Optional ResponseDirector gate: (info) => ({type} | true | null).
    // null denies the spawn; {type} forces the vehicle type.
    this.spawnGateFn = null;
  }

  /** True if any unit currently has sight of the player (wanted decay gate). */
  anyCanSeePlayer() {
    return this._anySee;
  }

  _isRoad(world, tx, ty) {
    return this.graph.isRoad(tx, ty);
  }

  _canSee(vehicle, player) {
    const dx = player.x - vehicle.x;
    const dy = player.y - vehicle.y;
    const dist = Math.hypot(dx, dy);
    if (dist > this.cfg.detectionRadius) return false;
    if (dist < 130) return true; // point-blank: always spotted
    // Line of sight: sample along the segment, blocked by solid tiles
    // (buildings etc.), matching how sight lines work in the city.
    const ts = this.world.tileSize;
    const steps = Math.max(1, Math.ceil(dist / 20));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const sx = vehicle.x + dx * t;
      const sy = vehicle.y + dy * t;
      const tile = this.world.tileAt(Math.floor(sx / ts), Math.floor(sy / ts));
      if (SOLID_TILES.has(tile)) return false;
    }
    return true;
  }

  _spawnPolice(player, forcedType = null) {
    const world = this.world;
    const ts = world.tileSize;
    const cfg = this.cfg;
    const stations = this.world.policeStations || [];
    for (let attempt = 0; attempt < 50; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = cfg.spawnMinDist + Math.random() * (cfg.spawnMaxDist - cfg.spawnMinDist);
      // Phase 5: half of dispatch attempts anchor on a police station
      // (response rolls out of the precinct), still distance-validated
      // against the player below.
      const useStation = stations.length > 0 && Math.random() < 0.5;
      const anchor = useStation ? stations[Math.floor(Math.random() * stations.length)] : player;
      const px = anchor.x + Math.cos(ang) * dist;
      const py = anchor.y + Math.sin(ang) * dist;
      const tile = this.graph.snapToRoad(Math.floor(px / ts), Math.floor(py / ts), 18);
      if (!tile) continue;
      const spotX = (tile.x + 0.5) * ts;
      const spotY = (tile.y + 0.5) * ts;
      if (Math.hypot(spotX - player.x, spotY - player.y) < 240) continue;
      // Heading with a clear run ahead (like civilian spawning).
      const valid = [];
      for (let hi = 0; hi < 4; hi++) {
        const v = HEADING_VEC[hi];
        if (this._isRoad(world, tile.x + v.x, tile.y + v.y) && this._isRoad(world, tile.x + v.x * 2, tile.y + v.y * 2)) {
          valid.push(hi);
        }
      }
      if (valid.length === 0) continue;
      const headingIndex = valid[Math.floor(Math.random() * valid.length)];
      const type = forcedType || POLICE_TYPES[Math.floor(Math.random() * POLICE_TYPES.length)];
      const vehicle = new TrafficVehicle(world, {
        id: this._nextId++,
        x: spotX,
        y: spotY,
        angle: HEADING_ANGLES[headingIndex],
        speed: cfg.patrolSpeed,
        maxSpeed: cfg.patrolSpeed,
        headingIndex,
        targetSpeed: cfg.patrolSpeed,
        type,
      });
      vehicle.isPolice = true;
      const lanePt = vehicle.laneWaypoint(world, tile.x, tile.y, headingIndex);
      vehicle.x = lanePt.x;
      vehicle.y = lanePt.y;
      vehicle._initTargetTile(world);
      // Dispatched units know roughly where the incident is, so spawn them
      // already heading toward the player's district instead of patrolling
      // until a chance sighting.
      const record = {
        vehicle,
        state: PoliceState.SEARCH,
        lastSeen: { x: player.x, y: player.y },
        seeAge: Infinity,
        detectTimer: 0,
        replanTimer: 0,
        searchTimer: 0,
        age: 0,
        goalTile: null,
      };
      this._buildRoute(record, {
        x: Math.floor(player.x / ts),
        y: Math.floor(player.y / ts),
      });
      this.records.push(record);
      if (this.population) {
        this.population.register(vehicle, {
          category: VEHICLE_CATEGORIES.POLICE,
          protected: true,
          state: LIFECYCLE.ACTIVE,
        });
      }
      return true;
    }
    return false;
  }

  /** Build (or rebuild) an A* route for a record toward goalTile. */
  _buildRoute(record, goalTile) {
    const world = this.world;
    const veh = record.vehicle;
    record.replanTimer = this.cfg.replanInterval;
    record.goalTile = goalTile;
    const vt = veh.tileAtPixel(world);
    const path = this.graph.findPath({ x: vt.tx, y: vt.ty }, goalTile);
    if (!path || path.length < 2) return false;
    const points = [];
    let prevDir = headingBetween(path[0], path[1]);
    for (let i = 1; i < path.length; i++) {
      const dir = i < path.length - 1 ? headingBetween(path[i], path[i + 1]) : prevDir;
      const isTurn = dir !== prevDir;
      const isLast = i === path.length - 1;
      // Keep EVERY tile waypoint as well as corners and the final tile:
      // dense lane-centre waypoints stop fast cruisers from cutting
      // across pavements on the inside/outside of a turn (Phase 5 fix
      // for the flaky police on-road metric).
      if (i > 0) {
        const p = veh.laneWaypoint(world, path[i].x, path[i].y, isLast ? prevDir : dir);
        if (Math.hypot(p.x - veh.x, p.y - veh.y) > 18) {
          // Flag corners so the driver commits to the apex instead of
          // slicing the pavement on the outside of the turn.
          points.push(isTurn && !isLast ? { x: p.x, y: p.y, corner: true } : p);
        }
      }
      prevDir = dir;
    }
    if (points.length === 0) return false;
    veh.setRoute(points);
    // Keep headingIndex roughly aligned with travel for leader checks.
    veh.headingIndex = headingBetween(path[0], path[1]);
    return true;
  }

  _leaderSpeedFor(veh, others) {
    const cfgFollow = CONFIG.traffic;
    const f = HEADING_VEC[veh.headingIndex];
    const r = [
      { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 }, { x: 0, y: -1 },
    ][veh.headingIndex];
    let bestDist = Infinity;
    let bestSpeed = null;
    const consider = (ox, oy, oangle, ospeed) => {
      const dx = ox - veh.x;
      const dy = oy - veh.y;
      const forward = dx * f.x + dy * f.y;
      if (forward <= 24 || forward >= cfgFollow.followLookahead) return;
      if (Math.abs(dx * r.x + dy * r.y) > 24) return;
      let d = Math.abs(oangle - veh.angle) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d > 0.6) return;
      if (forward < bestDist) {
        bestDist = forward;
        bestSpeed = ospeed;
      }
    };
    for (const o of others) {
      if (o === veh) continue;
      consider(o.x, o.y, o.angle, o.speed);
    }
    const p = this._playerRef;
    if (p && Number.isFinite(p.x)) consider(p.x, p.y, p.angle ?? 0, p.speed ?? 0);
    if (bestSpeed === null) return -1;
    if (bestDist < 40) return 0;
    return bestSpeed;
  }

  _separateFrom(record, others) {
    const veh = record.vehicle;
    const ts = this.world.tileSize;
    const minDist = CONFIG.traffic.collisionRadius * 2;
    for (const o of others) {
      if (o === veh) continue;
      const dx = veh.x - o.x;
      const dy = veh.y - o.y;
      const d = Math.hypot(dx, dy);
      if (d >= minDist || d === 0) continue;
      const push = ((minDist - d) / 2) * 0.8;
      const nx = dx / d;
      const ny = dy / d;
      const tx = veh.x + nx * push;
      const ty = veh.y + ny * push;
      // Only nudge while the result stays on asphalt; shoving a cruiser
      // over a kerb while several units crowd the player looked wrong.
      const onRoad = this._isRoad(this.world, Math.floor(tx / ts), Math.floor(ty / ts));
      if (!this.world.isSolidAtPixel(tx, ty) && onRoad) {
        veh.x = tx;
        veh.y = ty;
      }
    }
  }

  update(dt, player, wanted, civilianVehicles = []) {
    const world = this.world;
    const ts = world.tileSize;
    const cfg = this.cfg;
    this._playerRef = player;
    if (!cfg.enabled) return;

    const level = wanted ? wanted.level : 0;
    const desired = level > 0 ? (cfg.maxByLevel[level] ?? 0) : 0;
    const activeCount = this.records.filter(
      (r) => r.state === PoliceState.DETECTION || r.state === PoliceState.PURSUIT || r.state === PoliceState.SEARCH,
    ).length;

    this._spawnTimer -= dt;
    if (activeCount < desired && this.records.length < desired + 2 && this._spawnTimer <= 0) {
      let decision = true;
      if (this.spawnGateFn) {
        decision = this.spawnGateFn({ level, activeCount, desired, activeTotal: this.records.length });
      }
      if (decision) {
        const forcedType = decision && typeof decision === 'object' ? decision.type || null : null;
        if (this._spawnPolice(player, forcedType)) this._spawnTimer = cfg.spawnInterval;
      }
    }

    this._anySee = false;
    const allVehicles = [...civilianVehicles, ...this.records.map((r) => r.vehicle)];

    for (let ri = this.records.length - 1; ri >= 0; ri--) {
      const record = this.records[ri];
      const veh = record.vehicle;
      record.age += dt;
      const distToPlayer = Math.hypot(player.x - veh.x, player.y - veh.y);
      const see = this._canSee(veh, player);
      if (see) {
        record.lastSeen = { x: player.x, y: player.y };
        record.seeAge = 0;
        this._anySee = true;
      } else {
        record.seeAge += dt;
      }
      const pursuitSpeed = cfg.speedsByLevel[level] || cfg.patrolSpeed;

      switch (record.state) {
        case PoliceState.PATROL: {
          veh.targetSpeed = cfg.patrolSpeed;
          if (level > 0 && see) {
            record.state = PoliceState.DETECTION;
            record.detectTimer = 0;
          }
          break;
        }
        case PoliceState.DETECTION: {
          veh.targetSpeed = Math.round(pursuitSpeed * 0.9);
          if (see) {
            record.detectTimer += dt;
            if (record.detectTimer >= cfg.acquireTime) {
              record.state = PoliceState.PURSUIT;
              record.replanTimer = 0;
              record.goalTile = null;
            }
          } else if (level === 0) {
            record.state = PoliceState.PATROL;
          } else {
            record.state = PoliceState.SEARCH;
            record.searchTimer = 0;
          }
          break;
        }
        case PoliceState.PURSUIT: {
          veh.maxSpeed = pursuitSpeed;
          veh.targetSpeed = pursuitSpeed;
          if (level === 0) {
            record.state = PoliceState.DISENGAGEMENT;
            veh.clearRoute();
            break;
          }
          record.replanTimer -= dt;
          const px = player.x + (player.vx || 0) * 0.4;
          const py = player.y + (player.vy || 0) * 0.4;
          const goalTile = { x: Math.floor(px / ts), y: Math.floor(py / ts) };
          const goalMoved =
            !record.goalTile ||
            Math.abs(record.goalTile.x - goalTile.x) + Math.abs(record.goalTile.y - goalTile.y) >= 3;
          if (record.replanTimer <= 0 || goalMoved || veh.route.length === 0) {
            this._buildRoute(record, goalTile);
          }
          if (!see && record.seeAge > cfg.loseSightTime) {
            record.state = PoliceState.SEARCH;
            record.searchTimer = 0;
            if (record.lastSeen) {
              this._buildRoute(record, {
                x: Math.floor(record.lastSeen.x / ts),
                y: Math.floor(record.lastSeen.y / ts),
              });
            }
          }
          break;
        }
        case PoliceState.SEARCH: {
          veh.targetSpeed = cfg.searchSpeed;
          if (level === 0) {
            record.state = PoliceState.DISENGAGEMENT;
            veh.clearRoute();
          } else if (see) {
            record.state = PoliceState.DETECTION;
            record.detectTimer = 0;
          } else {
            record.searchTimer += dt;
            if (veh.route.length === 0) {
              if (record.searchTimer > cfg.searchTime) {
                record.state = PoliceState.PATROL;
                veh.clearRoute();
              } else if (record.lastSeen) {
                // Sweep a nearby road tile around the last-known position.
                const lx = Math.floor(record.lastSeen.x / ts);
                const ly = Math.floor(record.lastSeen.y / ts);
                const near = this.graph.snapToRoad(
                  lx + Math.round((Math.random() * 2 - 1) * 4),
                  ly + Math.round((Math.random() * 2 - 1) * 4),
                  10,
                );
                if (near) this._buildRoute(record, near);
              }
            }
          }
          break;
        }
        case PoliceState.DISENGAGEMENT: {
          veh.targetSpeed = cfg.patrolSpeed;
          if (veh.route.length > 0) veh.clearRoute();
          if (distToPlayer > cfg.cullDist || record.age > 120) {
            if (this.population) this.population.unregister(record.vehicle);
            this.records.splice(ri, 1);
            continue;
          }
          break;
        }
        default:
          break;
      }

      // Head-on yielding against nearby traffic (corridor check inside).
      for (const o of allVehicles) {
        if (o === veh) continue;
        if (Math.hypot(o.x - veh.x, o.y - veh.y) < 90) veh.avoidOppositeDirection(o);
      }
      // Phase 16: a detonated cruiser is a wreck — it does not pursuit-drive.
      if ((veh.damage || 0) >= 100) { veh.speed = 0; veh.throttle = 0; veh.brake = 1; continue; }
      const leader = this._leaderSpeedFor(veh, allVehicles);
      veh.update(dt, world, leader);
      this._separateFrom(record, allVehicles);
      // Cull patrol remnants that wandered far away while unwantended.
      if (record.state === PoliceState.PATROL && level === 0 && distToPlayer > cfg.cullDist) {
        if (this.population) this.population.unregister(record.vehicle);
        this.records.splice(ri, 1);
      }
    }

    this.vehicles = this.records.map((r) => r.vehicle);
  }

  /** Physical contact with the player (no wanted heat — civilians only). */
  collidePlayer(player) {
    let count = 0;
    for (const v of this.vehicles) {
      if (v.collideWithPlayer(player)) count++;
    }
    return count;
  }
}
