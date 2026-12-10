import { CONFIG } from '../core/config.js';

/**
 * TrafficPerception — local sensing for one vehicle: nearest leader ahead
 * in the same lane (plus the player as a leader), with bumper gap.
 *
 * Deliberately cheap: O(vehicles) per query over the ≤36-vehicle civilian
 * population, no graph searches. The AI samples this at its reaction
 * cadence and coasts on the snapshot in between.
 */
export class TrafficPerception {
  constructor(world) {
    this.world = world;
    this.cfg = CONFIG.traffic;
  }

  /**
   * Leader snapshot for `vehicle` among `vehicles` (+ optional player).
   * Returns { leader, gap, leaderSpeed } — gap is bumper-to-bumper px
   * (centre distance minus half lengths), leaderSpeed -1 = none.
   */
  computeLeader(vehicle, vehicles, player = null) {
    const cfg = this.cfg;
    const f = {
      x: Math.sin(vehicle.angle ?? 0),
      y: -Math.cos(vehicle.angle ?? 0),
    };
    // Use the navigation heading when available (lane direction), which
    // is steadier than the visual angle mid-turn.
    if (vehicle.headingIndex !== undefined) {
      const vecs = [
        { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }, { x: -1, y: 0 },
      ];
      f.x = vecs[vehicle.headingIndex].x;
      f.y = vecs[vehicle.headingIndex].y;
    }
    const r = { x: -f.y, y: f.x };
    let best = null;
    let bestForward = Infinity;

    const consider = (o, halfLen) => {
      if (!o || o === vehicle) return;
      const dx = o.x - vehicle.x;
      const dy = o.y - vehicle.y;
      const forward = dx * f.x + dy * f.y;
      if (forward <= 24 || forward >= cfg.followLookahead) return;
      const lateral = Math.abs(dx * r.x + dy * r.y);
      if (lateral > 24) return;
      let d = Math.abs((o.angle ?? 0) - (vehicle.angle ?? 0)) % (Math.PI * 2);
      if (d > Math.PI) d = Math.PI * 2 - d;
      if (d > 0.6) return;
      if (forward < bestForward) {
        bestForward = forward;
        best = { leader: o, gap: forward - (vehicle.halfLength ?? 21) - (halfLen ?? o.halfLength ?? 21), leaderSpeed: o.speed ?? 0 };
      }
    };

    for (const o of vehicles) consider(o, o.halfLength);
    if (player && Number.isFinite(player.x)) consider(player, 23);
    if (!best) return { leader: null, gap: Infinity, leaderSpeed: -1 };
    best.gap = Math.max(0, best.gap);
    return best;
  }
}
