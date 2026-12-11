import { CONFIG } from '../core/config.js';
import { RoadGraph } from './roadGraph.js';

/**
 * Mission manager (Phase 4). Reusable delivery-mission system structured
 * for future categories:
 *  - MissionManager owns sequencing/state (idle -> pickup -> delivery ->
 *    success/failure -> idle) and timers.
 *  - Mission data is a plain object ({id, type, phase, pickup, dropoff,
 *    timeLeft, reward, ...}); new mission types plug in by generating
 *    their own objective data and phase transitions in update step hooks.
 *  - Rewards go through Economy; notifications go through onNotify
 *    (HUD toast); markers/HUD read getMarker()/getState(). Nothing here
 *    is hardcoded into the main game loop.
 */
export class MissionManager {
  constructor(world, economy, { roadGraph = null, onNotify = null, onMissionEvent = null } = {}) {
    this.world = world;
    this.economy = economy;
    this.cfg = CONFIG.missions;
    this.graph = roadGraph || new RoadGraph(world);
    this.onNotify = onNotify;
    this.onMissionEvent = onMissionEvent; // optional: (kind, mission) => {} — wanted hooks
    this.mission = null;
    this._nextId = 1;
    this._idleTimer = this.cfg.offerDelay;
    this.stats = { offered: 0, completed: 0, failed: 0, earned: 0 };
  }

  _notify(text, duration = 2.2) {
    if (this.onNotify) this.onNotify(text, duration);
  }

  /** Phase 9: MissionSystem delegate entry point (no-op if one is running). */
  offerNow(player) {
    if (this.mission) return false;
    this._startMission(player);
    return !!this.mission;
  }

  _randomRoadSpotNear(x, y, minDist, maxDist) {
    const ts = this.world.tileSize;
    for (let attempt = 0; attempt < 60; attempt++) {
      const ang = Math.random() * Math.PI * 2;
      const dist = minDist + Math.random() * (maxDist - minDist);
      const px = x + Math.cos(ang) * dist;
      const py = y + Math.sin(ang) * dist;
      const tile = this.graph.snapToRoad(Math.floor(px / ts), Math.floor(py / ts), 28);
      if (!tile) continue;
      const sx = (tile.x + 0.5) * ts;
      const sy = (tile.y + 0.5) * ts;
      const d = Math.hypot(sx - x, sy - y);
      if (d < minDist * 0.6) continue;
      return { x: sx, y: sy, tile };
    }
    return null;
  }

  _placeName(x, y) {
    const loc = this.world.locationAtPixel ? this.world.locationAtPixel(x, y) : null;
    return loc && loc.name ? loc.name : 'the city';
  }

  _startMission(player) {
    const pickup = this._randomRoadSpotNear(player.x, player.y, this.cfg.pickupMinDist, this.cfg.pickupMaxDist);
    if (!pickup) {
      this._idleTimer = 3;
      return;
    }
    this.mission = {
      id: this._nextId++,
      type: 'delivery',
      phase: 'pickup', // 'pickup' -> 'delivery'
      pickup,
      dropoff: null,
      timeLeft: null,
      timeLimit: null,
      reward: 0,
      description: `Pick up the package in ${this._placeName(pickup.x, pickup.y)}`,
    };
    this.stats.offered += 1;
    this._notify('NEW DELIVERY — FOLLOW THE MARKER', 2.6);
  }

  _collectPackage() {
    const m = this.mission;
    const spot = this._randomRoadSpotNear(
      m.pickup.x, m.pickup.y, this.cfg.dropoffMinDist, this.cfg.dropoffMaxDist,
    );
    if (!spot) {
      // Fallback: deliver back near pickup (should not happen on this map).
      m.dropoff = { ...m.pickup };
    } else {
      m.dropoff = spot;
    }
    const dist = Math.hypot(m.dropoff.x - m.pickup.x, m.dropoff.y - m.pickup.y);
    m.timeLimit = dist / this.cfg.expectedSpeed * this.cfg.timeFactor + this.cfg.timeBonus;
    m.timeLeft = m.timeLimit;
    m.reward = Math.round((this.cfg.baseReward + dist * this.cfg.rewardPerPx) / 5) * 5;
    m.phase = 'delivery';
    m.description = `Deliver the package to ${this._placeName(m.dropoff.x, m.dropoff.y)}`;
    this._notify('PACKAGE PICKED UP — DELIVER IT IN TIME!', 2.6);
  }

  _finish(success) {
    const m = this.mission;
    if (this.onMissionEvent) this.onMissionEvent(success ? 'complete' : 'fail', m);
    if (success) {
      this.economy.earn(m.reward, 'delivery');
      this.stats.completed += 1;
      this.stats.earned += m.reward;
      this._notify(`DELIVERED! +$${m.reward.toLocaleString('en-US')}`, 3);
    } else {
      this.stats.failed += 1;
      this._notify('TIME EXPIRED — DELIVERY FAILED', 3);
    }
    this.mission = null;
    this._idleTimer = this.cfg.rewardDelay;
  }

  update(dt, player) {
    if (!this.cfg.enabled) return;
    if (!this.mission) {
      this._idleTimer -= dt;
      if (this._idleTimer <= 0) this._startMission(player);
      return;
    }
    const m = this.mission;
    if (m.phase === 'pickup') {
      if (Math.hypot(player.x - m.pickup.x, player.y - m.pickup.y) < this.cfg.arriveRadius) {
        this._collectPackage();
      }
    } else if (m.phase === 'delivery') {
      m.timeLeft -= dt;
      if (m.timeLeft <= 0) {
        this._finish(false);
      } else if (Math.hypot(player.x - m.dropoff.x, player.y - m.dropoff.y) < this.cfg.arriveRadius) {
        this._finish(true);
      }
    }
  }

  /** Current world marker {x, y, phase} for renderer/minimap, or null. */
  getMarker() {
    if (!this.mission) return null;
    const target = this.mission.phase === 'pickup' ? this.mission.pickup : this.mission.dropoff;
    if (!target) return null;
    return { x: target.x, y: target.y, phase: this.mission.phase };
  }

  /** HUD-facing mission state, or null when idle. */
  getState() {
    if (!this.mission) return null;
    const m = this.mission;
    return {
      id: m.id,
      type: m.type,
      phase: m.phase,
      description: m.description,
      timeLeft: m.timeLeft,
      timeLimit: m.timeLimit,
      reward: m.reward,
    };
  }
}
