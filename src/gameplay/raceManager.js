import { CONFIG } from '../core/config.js';
import { loadSave, storeSave } from './saveData.js';

/** Format a millisecond lap time as m:ss.mmm (or --:--.- when null). */
export function formatLapTime(ms) {
  if (ms == null || !Number.isFinite(ms)) return '--:--.-';
  const total = Math.max(0, Math.round(ms));
  const minutes = Math.floor(total / 60000);
  const seconds = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return `${minutes}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

/**
 * Time-trial racing (Phase 5). A circuit is generated on the road graph
 * from the player's position: loop waypoints around the start connected
 * by A* paths, with checkpoint gates spaced along the route. Checkpoints
 * must be passed in order; the lap finishes back at the start tile.
 * Best lap persists in the versioned localStorage save (saveData.js).
 * Phases: idle -> countdown (3-2-1-GO, notified) -> racing -> finished.
 */
export class RaceManager {
  constructor(world, { roadGraph = null, onNotify = null } = {}) {
    this.world = world;
    this.cfg = CONFIG.race;
    this.graph = roadGraph || null; // injected by Game (shared with police)
    this.onNotify = onNotify;
    this.phase = 'idle'; // idle | countdown | racing | finished
    this.checkpoints = []; // [{x,y} px centres], last = start/finish
    this.index = 0;
    this.countdownT = 0;
    this._lastCountShown = null;
    this.lapTime = 0; // seconds, racing only
    this.finalTimeMs = null;
    this.newBest = false;
    this._finishTimer = 0;
    this.bestLapMs = loadSave().bestLapMs;
  }

  _notify(text, duration = 2.2) {
    if (this.onNotify) this.onNotify(text, duration);
  }

  setGraph(graph) {
    this.graph = graph;
  }

  /** Build the checkpoint circuit from the player's current tile. */
  _buildCircuit(player) {
    if (!this.graph) return null;
    const ts = this.world.tileSize;
    const startTile = this.graph.snapToRoad(
      Math.floor(player.x / ts), Math.floor(player.y / ts), 14,
    );
    if (!startTile) return null;
    const cfg = this.cfg;
    // Deterministic per start tile (mulberry32 seeded by tile coords) so
    // restarting from the same spot reproduces the same lap — otherwise
    // best-lap times across attempts would not be comparable.
    let rngState = (startTile.x * 73856093) ^ (startTile.y * 19349663) ^ 0x9e3779b9;
    const rng = () => {
      rngState = (rngState + 0x6d2b79f5) | 0;
      let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    for (let attempt = 0; attempt < 24; attempt++) {
      const n = cfg.waypointCount;
      const waypoints = [];
      let ok = true;
      for (let i = 0; i < n; i++) {
        const ang = (i / n) * Math.PI * 2 + (rng() - 0.5) * 0.7;
        const rad = cfg.waypointRadiusTiles[0] +
          rng() * (cfg.waypointRadiusTiles[1] - cfg.waypointRadiusTiles[0]);
        // Clamp into the world first: near map edges (or the top of the
        // larger city) a loop waypoint can otherwise fall off-map and
        // every build attempt would fail. Waypoints also stay on land:
        // south of the waterfront road is beach/water with no roads.
        const maxWy = (this.world.beachStartY ?? this.world.height) - 4;
        const wx = Math.min(this.world.width - 3, Math.max(2, Math.round(startTile.x + Math.cos(ang) * rad)));
        const wy = Math.min(maxWy, Math.max(2, Math.round(startTile.y + Math.sin(ang) * rad)));
        const t = this.graph.snapToRoad(wx, wy, 24);
        if (!t) { ok = false; break; }
        waypoints.push(t);
      }
      if (!ok) continue;
      const loop = [startTile, ...waypoints, startTile];
      const tiles = [];
      let bad = false;
      for (let i = 0; i < loop.length - 1 && !bad; i++) {
        const seg = this.graph.findPath(loop[i], loop[i + 1]);
        if (!seg) { bad = true; break; }
        for (let j = tiles.length ? 1 : 0; j < seg.length; j++) tiles.push(seg[j]);
      }
      if (bad || tiles.length < 40) continue;
      // Place gates every ~checkpointSpacingPx along the route; final gate
      // is always the start tile (finish line).
      const checkpoints = [];
      let acc = 0;
      for (let i = 1; i < tiles.length; i++) {
        acc += ts; // each step is one tile
        if (acc >= cfg.checkpointSpacingPx && i < tiles.length - 1) {
          checkpoints.push({ x: (tiles[i].x + 0.5) * ts, y: (tiles[i].y + 0.5) * ts });
          acc = 0;
        }
      }
      checkpoints.push({ x: (startTile.x + 0.5) * ts, y: (startTile.y + 0.5) * ts });
      if (checkpoints.length >= 4) return checkpoints;
    }
    return null;
  }

  /** Start a time trial from the player's position. Returns success. */
  start(player) {
    if (!this.cfg.enabled) return false;
    const checkpoints = this._buildCircuit(player);
    if (!checkpoints) {
      this._notify('NO RACE ROUTE FOUND HERE', 2);
      return false;
    }
    this.checkpoints = checkpoints;
    this.index = 0;
    this.lapTime = 0;
    this.finalTimeMs = null;
    this.newBest = false;
    this.phase = 'countdown';
    this.countdownT = this.cfg.countdownTime;
    this._lastCountShown = null;
    this._notify('TIME TRIAL — FOLLOW THE CHECKPOINTS', 2.4);
    return true;
  }

  abort() {
    if (this.phase === 'idle') return;
    this.phase = 'idle';
    this.checkpoints = [];
    this.index = 0;
    this._notify('RACE ABANDONED', 1.8);
  }

  toggle(player) {
    if (this.phase === 'idle' || this.phase === 'finished') return this.start(player);
    this.abort();
    return false;
  }

  _finish() {
    this.finalTimeMs = Math.round(this.lapTime * 1000);
    this.newBest = this.bestLapMs == null || this.finalTimeMs < this.bestLapMs;
    if (this.newBest) {
      this.bestLapMs = this.finalTimeMs;
      storeSave({ bestLapMs: this.bestLapMs });
    }
    this.phase = 'finished';
    this._finishTimer = this.cfg.finishHoldTime;
    this._notify(
      `FINISH ${formatLapTime(this.finalTimeMs)}${this.newBest ? ' — NEW BEST LAP!' : ''}`,
      3.2,
    );
  }

  update(dt, player) {
    if (this.phase === 'countdown') {
      this.countdownT -= dt;
      const shown = Math.ceil(this.countdownT);
      if (shown >= 1 && shown <= 3 && shown !== this._lastCountShown) {
        this._lastCountShown = shown;
        this._notify(String(shown), 0.9);
      }
      if (this.countdownT <= 0) {
        this.phase = 'racing';
        this.lapTime = 0;
        this._notify('GO!', 1.2);
      }
      return;
    }
    if (this.phase === 'racing') {
      this.lapTime += dt;
      const target = this.checkpoints[this.index];
      if (target && Math.hypot(player.x - target.x, player.y - target.y) < this.cfg.checkpointRadius) {
        this.index += 1;
        if (this.index >= this.checkpoints.length) this._finish();
      }
      return;
    }
    if (this.phase === 'finished') {
      this._finishTimer -= dt;
      if (this._finishTimer <= 0) {
        this.phase = 'idle';
        this.checkpoints = [];
        this.index = 0;
      }
    }
  }

  /** Current checkpoint marker for renderer/minimap, or null. */
  getMarker() {
    if (this.phase === 'idle' || this.phase === 'finished') return null;
    const t = this.checkpoints[this.index];
    if (!t) return null;
    return { x: t.x, y: t.y, phase: 'checkpoint' };
  }

  isCountingDown() {
    return this.phase === 'countdown';
  }

  /** HUD-facing race state. */
  getState() {
    return {
      phase: this.phase,
      countdown: this.phase === 'countdown' ? Math.max(1, Math.ceil(this.countdownT)) : null,
      checkpointIndex: this.index,
      checkpointCount: this.checkpoints.length,
      lapTimeMs: this.phase === 'racing'
        ? Math.round(this.lapTime * 1000)
        : this.finalTimeMs,
      bestLapMs: this.bestLapMs,
      newBest: this.newBest,
    };
  }
}
