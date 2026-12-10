import { CONFIG } from '../core/config.js';

/**
 * TrafficLightManager — functional signal controllers for the city's
 * major intersections.
 *
 * Two-phase operation (conflicting directions NEVER green together):
 *   NS green (22s) → NS yellow (3s) → all-red (1s) →
 *   EW green (22s) → EW yellow (3s) → all-red (1s) → repeat (52s).
 * All timings come from CONFIG.traffic.signals and are tunable live.
 * Each controller has a deterministic phase offset so the whole city is
 * not synchronized.
 *
 * Signalized intersections = generated intersection rects that overlap a
 * main road segment (ring/central roads) when `mainRoadsOnly` is set.
 */
const NS_HEADINGS = new Set([0, 2]); // travelling north or south

export class TrafficLightManager {
  constructor(world, cfg = CONFIG.traffic.signals) {
    this.world = world;
    this.cfg = {
      greenTime: cfg?.greenTime ?? 22,
      yellowTime: cfg?.yellowTime ?? 3,
      allRedTime: cfg?.allRedTime ?? 1,
      mainRoadsOnly: cfg?.mainRoadsOnly ?? true,
    };
    this.cycle = 2 * (this.cfg.greenTime + this.cfg.yellowTime + this.cfg.allRedTime);
    this.controllers = [];
    this._byTile = new Map(); // "x,y" tile -> controller (rect lookup)
    this._buildControllers();
  }

  _buildControllers() {
    const intersections = this.world.intersections || [];
    const mains = (this.world.roadSegments || []).filter((s) => s.main);
    const overlapsMain = (r) =>
      mains.some((s) => r.x < s.x + s.w && r.x + r.w > s.x && r.y < s.y + s.h && r.y + r.h > s.y);
    const chosen = this.cfg.mainRoadsOnly ? intersections.filter(overlapsMain) : intersections.slice();
    chosen.forEach((rect, i) => {
      // Deterministic per-intersection offset in [0, cycle).
      const hash = ((i + 1) * 2654435761) % 100000;
      const controller = {
        rect,
        index: i,
        offset: (hash / 100000) * this.cycle,
      };
      this.controllers.push(controller);
      for (let ty = rect.y; ty < rect.y + rect.h; ty++) {
        for (let tx = rect.x; tx < rect.x + rect.w; tx++) {
          this._byTile.set(`${tx},${ty}`, controller);
        }
      }
    });
  }

  get count() {
    return this.controllers.length;
  }

  controllerAtTile(tx, ty) {
    return this._byTile.get(`${tx},${ty}`) || null;
  }

  isSignalizedRect(rect) {
    return this.controllers.some(
      (c) => c.rect.x === rect.x && c.rect.y === rect.y && c.rect.w === rect.w && c.rect.h === rect.h,
    );
  }

  /**
   * Phase for a controller at absolute simulation time t:
   * 'ns-green' | 'ns-yellow' | all-red | 'ew-green' | 'ew-yellow'.
   */
  phaseAt(controller, t) {
    const { greenTime: G, yellowTime: Y, allRedTime: A } = this.cfg;
    let lt = (t + controller.offset) % this.cycle;
    if (lt < 0) lt += this.cycle;
    if (lt < G) return 'ns-green';
    lt -= G;
    if (lt < Y) return 'ns-yellow';
    lt -= Y;
    if (lt < A) return 'all-red';
    lt -= A;
    if (lt < G) return 'ew-green';
    lt -= G;
    if (lt < Y) return 'ew-yellow';
    return 'all-red';
  }

  /** Signal aspect for traffic travelling along `heading` (0N 1E 2S 3W). */
  stateForHeading(controller, heading, t) {
    if (!controller) return 'green';
    const phase = this.phaseAt(controller, t);
    const ns = NS_HEADINGS.has(heading);
    if (phase === 'ns-green') return ns ? 'green' : 'red';
    if (phase === 'ns-yellow') return ns ? 'yellow' : 'red';
    if (phase === 'ew-green') return ns ? 'red' : 'green';
    if (phase === 'ew-yellow') return ns ? 'red' : 'yellow';
    return 'red'; // all-red
  }

  /** Seconds until this heading's aspect next becomes green (debug/tests). */
  timeUntilGreen(controller, heading, t) {
    for (let s = 0; s < this.cycle; s += 0.5) {
      if (this.stateForHeading(controller, heading, t + s) === 'green') return s;
    }
    return this.cycle;
  }

  debugStats(t) {
    const counts = {};
    for (const c of this.controllers) {
      const p = this.phaseAt(c, t || 0);
      counts[p] = (counts[p] || 0) + 1;
    }
    return { controllers: this.controllers.length, cycle: this.cycle, phases: counts };
  }
}
