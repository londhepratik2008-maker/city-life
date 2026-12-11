import { TrafficLightManager } from './TrafficLightManager.js';
import { IntersectionManager } from './IntersectionManager.js';
import { TrafficQueueManager } from './TrafficQueueManager.js';
import { TrafficPerception } from './TrafficPerception.js';
import { TrafficVehicleAI } from './TrafficVehicleAI.js';
import { TrafficRecoveryManager } from './TrafficRecoveryManager.js';
import { distanceToStopLine } from './LaneFollowing.js';
import { SpatialGrid } from './SpatialGrid.js';
import { TRAFFIC_SPAWN_CONFIG } from './TrafficSpawnConfig.js';

/**
 * TrafficSimulation — orchestrates the civilian driving brain each frame:
 *   queues/junction occupancy → per-vehicle AI (IDM following + signals)
 *   → speed caps for TrafficVehicle → recovery for stuck vehicles.
 * Rendering is untouched; this module is pure simulation. Police are not
 * simulated here (emergency vehicles keep their Phase 4 route behaviour).
 */
export class TrafficSimulation {
  constructor(world) {
    this.world = world;
    this.lights = new TrafficLightManager(world);
    this.intersections = new IntersectionManager(world, this.lights);
    this.queues = new TrafficQueueManager(this.lights, this.intersections);
    this.perception = new TrafficPerception(world);
    this.recovery = new TrafficRecoveryManager(world);
    this._ai = new Map(); // vehicle -> TrafficVehicleAI
    this._caps = new Map(); // vehicle -> speed cap this frame
    this._prevApproach = new Map(); // vehicle -> {rect, dist, state, committed}
    // Phase 5: spatial grid (perception candidates) + simulation tiers.
    this.grid = new SpatialGrid(176);
    this.tierRadii = { near: 700, medium: 1600 }; // px from player
    this._tiers = new Map(); // vehicle -> 'near' | 'medium' | 'far'
    this._condition = 'normal';
    this._approaching = 0;
    this.simTime = 0;
    this._debugHist = new Map(); // vehicle -> recent {t,dist,speed,cap,action} (test aid)
    this.stats = {
      violations: 0, // crossed a stop line on red while uncommitted
      stoppedAtRedFrames: 0,
      profileCounts: {},
    };
  }

  /** Create/refresh the AI brain for a (re)spawned vehicle. */
  attachAI(vehicle, profile = null) {
    const ai = new TrafficVehicleAI(vehicle, profile);
    this._ai.set(vehicle, ai);
    this.stats.profileCounts[ai.profile.name] = (this.stats.profileCounts[ai.profile.name] || 0) + 1;
    return ai;
  }

  aiFor(vehicle) {
    return this._ai.get(vehicle) || null;
  }

  capFor(vehicle) {
    const cap = this._caps.get(vehicle);
    return cap === undefined ? -1 : cap;
  }

  /** Simulation tier for a vehicle this frame (NEAR/MEDIUM/FAR). */
  tierFor(vehicle) {
    return this._tiers.get(vehicle) || 'near';
  }

  _tierOf(vehicle, player) {
    if (!player || !Number.isFinite(player.x)) return 'near';
    const d = Math.hypot(vehicle.x - player.x, vehicle.y - player.y);
    if (d <= this.tierRadii.near) return 'near';
    if (d <= this.tierRadii.medium) return 'medium';
    return 'far';
  }

  /**
   * Current traffic condition derived from actuals (Phase 5 §3):
   * population vs soft cap + stopped fraction, measured this frame.
   */
  getCondition() {
    return this._condition;
  }

  update(dt, vehicles, ctx = {}) {
    this.simTime += dt;
    const env = {
      perception: this.perception,
      lights: this.lights,
      intersections: this.intersections,
      queues: this.queues,
      simTime: this.simTime,
      vehicles,
      player: ctx.player || null,
    };

    this.intersections.update(vehicles);
    this.queues.update(vehicles);
    this.grid.addAll(vehicles);

    this._approaching = 0;
    for (const v of vehicles) {
      if (v.playerControlled || v._parkedOwned) {
        // Phase 7/10: player-possessed, or a parked OWNED vehicle awaiting
        // retrieval — no AI cap this frame; it stays where it was left.
        this._tiers.set(v, 'near');
        this._caps.set(v, -1);
        continue;
      }
      const tier = this._tierOf(v, env.player);
      this._tiers.set(v, tier);
      env.tier = tier;
      if (tier === 'far') {
        // FAR tier: lightweight (no perception/queues), but signals are
        // still obeyed with a cheap approach check so distant traffic
        // never runs reds unseen (Phase 5 limitation fix).
        let cap = v.targetSpeed ?? -1;
        const aiFar = this._ai.get(v);
        const approach = this.intersections.approachInfo(v, 320);
        if (aiFar && approach && approach.controller && !approach.inside) {
          aiFar.approach = approach;
          const state = this.lights.stateForHeading(approach.controller, v.headingIndex, this.simTime);
          aiFar.lastSignalState = state;
          if (state === 'red' && !aiFar.committed) {
            cap = Math.min(cap, aiFar.model.stopSpeed(Math.max(0, approach.distToLine - 16), v.speed || 0));
            aiFar.signalAction = 'stop';
          } else if (state === 'yellow' && !aiFar.committed) {
            if (aiFar._yellowLatch === null) {
              aiFar._yellowLatch = aiFar.model.canStopComfortably(approach.distToLine, v.speed || 0) ? 'stop' : 'go';
            }
            if (aiFar._yellowLatch === 'stop') {
              cap = Math.min(cap, aiFar.model.stopSpeed(Math.max(0, approach.distToLine - 16), v.speed || 0));
              aiFar.signalAction = 'stop';
            } else {
              aiFar.committed = true;
              aiFar.signalAction = 'proceed';
            }
          } else {
            aiFar.signalAction = 'proceed';
            if (state !== 'yellow') aiFar._yellowLatch = null;
          }
          this._checkCompliance(v, aiFar);
        } else if (aiFar) {
          aiFar.approach = approach;
          if (!approach) { aiFar.committed = false; aiFar._yellowLatch = null; }
        }
        this._caps.set(v, cap);
        continue;
      }
      env.candidates = this.grid.queryCircle(v.x, v.y, 240);
      if (env.extraVehicles) {
        for (const ev of env.extraVehicles) {
          if (Math.hypot(ev.x - v.x, ev.y - v.y) < 320 && !env.candidates.includes(ev)) {
            env.candidates.push(ev);
          }
        }
      }
      let ai = this._ai.get(v);
      if (!ai) ai = this.attachAI(v);
      const cap = ai.update(dt, env);
      this._caps.set(v, cap);
      if (ai.approach) this._approaching++;
      if (this._debugCompliance) {
        let hist = this._debugHist.get(v);
        if (!hist) { hist = []; this._debugHist.set(v, hist); }
        hist.push({
          t: Math.round(this.simTime * 10) / 10,
          dist: ai.approach ? Math.round(ai.approach.distToLine) : null,
          speed: Math.round(v.speed || 0),
          cap: Math.round(cap),
          action: ai.signalAction,
          state: ai.lastSignalState,
        });
        if (hist.length > 300) hist.splice(0, hist.length - 300);
      }
      if (ai.signalAction === 'stop' && Math.abs(v.speed || 0) < 2) {
        this.stats.stoppedAtRedFrames++;
      }
      this._checkCompliance(v, ai);
    }

    // Recovery only judges NEAR/MEDIUM vehicles (FAR stops at distant
    // reds are legitimate and mostly off-screen).
    this.recovery.update(dt, vehicles.filter((v) => this._tiers.get(v) !== 'far' && (v.damage || 0) < 100), (veh) => {
      const a = this._ai.get(veh);
      return a ? a.isLegitimatelyStopped() : false;
    });

    // Traffic condition from actuals (Phase 5 §3).
    {
      const pop = vehicles.length;
      let stopped = 0;
      for (const v of vehicles) if (Math.abs(v.speed || 0) < 2) stopped++;
      const stoppedFrac = pop ? stopped / pop : 0;
      const softCap = TRAFFIC_SPAWN_CONFIG.softCap;
      if (pop < 4) this._condition = 'empty';
      else if (stoppedFrac > 0.38 && pop >= 8) this._condition = 'congested';
      else if (pop >= softCap * 0.7 || stoppedFrac > 0.22) this._condition = 'heavy';
      else if (pop < 10) this._condition = 'light';
      else this._condition = 'normal';
      this._stoppedFrac = stoppedFrac;
    }

    // Forget recycled vehicles.
    if (this._ai.size > Math.max(64, vehicles.length * 2)) {
      for (const v of [...this._ai.keys()]) {
        if (!vehicles.includes(v)) {
          this._ai.delete(v);
          this._caps.delete(v);
          this._prevApproach.delete(v);
        }
      }
    }
    return this._caps;
  }

  _checkCompliance(vehicle, ai) {
    const prev = this._prevApproach.get(vehicle);
    const approach = ai.approach;
    // A heading change (turn decision taken while stopped at the corner)
    // recomputes the stop-line distance on a new axis — that is not a
    // crossing. Reset the tracker instead of counting it.
    if (prev && vehicle.headingIndex !== prev.heading) {
      this._prevApproach.delete(vehicle);
    }
    if (prev && approach && !approach.inside && approach.controller && prev.rect === approach.rect && vehicle.headingIndex === prev.heading) {
      const distNow = distanceToStopLine(vehicle, approach.rect, this.world.tileSize, 10);
      // The stop line sits 10px before the entry edge; a violation is
      // entering the junction proper (front past the edge), not creeping
      // a few px over the painted line while stopping.
      const crossed = prev.dist >= -10 && distNow < -10;
      if (crossed && prev.state === 'red' && !prev.committed) {
        this.stats.violations++;
        if (this._debugCompliance) {
          console.log(
            `[violation t=${this.simTime.toFixed(1)}] id=${vehicle.id} type=${vehicle.typeId} ` +
            `heading=${vehicle.headingIndex} speed=${vehicle.speed?.toFixed(0)} pos=(${vehicle.x.toFixed(0)},${vehicle.y.toFixed(0)}) ` +
            `rect=(${approach.rect.x},${approach.rect.y},${approach.rect.w}x${approach.rect.h}) ` +
            `distNow=${distNow.toFixed(1)} prevState=${prev.state} signalAction=${ai.signalAction} ` +
            `snapshotLeaderSpeed=${ai._snapshot?.leaderSpeed} yellowLatch=${ai._yellowLatch} ` +
            `profile=${ai.profile.name} hl=${vehicle.halfLength} brake=${vehicle.stopDeceleration} accel=${vehicle.acceleration} desired=${ai.desiredSpeed?.toFixed(0)}`,
          );
          const hist = this._debugHist.get(vehicle) || [];
          console.log('   hist:', hist.slice(-14).map((h) => `[${h.t} d=${h.dist} v=${h.speed} cap=${h.cap} ${h.state}/${h.action}]`).join(' '));
        }
      }
      this._prevApproach.set(vehicle, {
        rect: approach.rect,
        dist: distNow,
        state: ai.lastSignalState || prev.state,
        committed: ai.committed,
        heading: vehicle.headingIndex,
      });
    } else if (approach && approach.controller) {
      this._prevApproach.set(vehicle, {
        rect: approach.rect,
        dist: approach.distToLine,
        state: ai.lastSignalState || 'green',
        committed: ai.committed,
        heading: vehicle.headingIndex,
      });
    } else {
      this._prevApproach.delete(vehicle);
    }
  }

  debugStats() {
    const tiers = { near: 0, medium: 0, far: 0 };
    for (const t of this._tiers.values()) tiers[t] = (tiers[t] || 0) + 1;
    return {
      time: Math.round(this.simTime * 10) / 10,
      lights: this.lights.debugStats(this.simTime),
      queues: this.queues.debug(),
      recovery: { ...this.recovery.stats },
      violations: this.stats.violations,
      stoppedAtRedFrames: this.stats.stoppedAtRedFrames,
      profiles: { ...this.stats.profileCounts },
      aiCount: this._ai.size,
      condition: this._condition,
      stoppedFraction: Math.round((this._stoppedFrac || 0) * 100) / 100,
      tiers,
      approachingIntersections: this._approaching,
      stuckVehicles: this.recovery._stuck.size,
      gridCells: this.grid._cells.size,
    };
  }
}
