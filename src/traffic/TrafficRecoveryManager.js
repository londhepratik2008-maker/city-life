import { exitsAt } from './LaneFollowing.js';

/**
 * TrafficRecoveryManager — unsticks permanently blocked civilian vehicles
 * without ever teleporting them.
 *
 * A vehicle counts as stuck when it is (nearly) stopped for a sustained
 * period while NOT legitimately stopped (red light, queue, waiting for a
 * leader or a junction entry). Recovery escalates:
 *   1. reroute — at the next decision tile, take a different valid exit;
 *   2. reverse — turn around and drive back the way it came.
 * Positions are never written by this manager; steering stays with
 * TrafficVehicle's smooth lane following.
 */
export class TrafficRecoveryManager {
  constructor(world) {
    this.world = world;
    this._stuck = new Map(); // vehicle -> seconds
    this.stats = { reroutes: 0, reverses: 0, recoveries: 0 };
  }

  /**
   * @param isLegitimatelyStopped(vehicle) -> bool (from simulation/AI)
   */
  update(dt, vehicles, isLegitimatelyStopped) {
    const ts = this.world.tileSize;
    for (const v of vehicles) {
      const speed = Math.abs(v.speed || 0);
      const legit = isLegitimatelyStopped ? isLegitimatelyStopped(v) : false;
      if (speed < 2 && !legit) {
        const t = (this._stuck.get(v) || 0) + dt;
        this._stuck.set(v, t);
        if (t > 8) this._recover(v);
      } else {
        this._stuck.delete(v);
      }
    }
    // Forget recycled vehicles.
    if (this._stuck.size > vehicles.length * 2) {
      for (const v of [...this._stuck.keys()]) {
        if (!vehicles.includes(v)) this._stuck.delete(v);
      }
    }
  }

  _recover(v) {
    this._stuck.set(v, 0); // cooldown before the next escalation
    this.stats.recoveries++;
    const ts = this.world.tileSize;
    const tx = Math.floor(v.x / ts);
    const ty = Math.floor(v.y / ts);
    const atDecision = typeof v.isDecisionTile === 'function' ? v.isDecisionTile(this.world, tx, ty) : false;
    const exits = exitsAt(this.world, tx, ty);
    if (atDecision && exits.length > 1) {
      const alts = exits.filter((h) => h !== ((v.headingIndex + 2) % 4));
      const choices = alts.length ? alts : exits;
      const next = choices[Math.floor(Math.random() * choices.length)];
      if (next !== v.headingIndex) {
        v.headingIndex = next;
        if (typeof v._initTargetTile === 'function') v._initTargetTile(this.world);
        this.stats.reroutes++;
        return;
      }
    }
    // No junction handy (or already tried rerouting): back out the way we came.
    const reverse = ((v.headingIndex ?? 0) + 2) % 4;
    if (exits.includes(reverse)) {
      v.headingIndex = reverse;
      if (typeof v._initTargetTile === 'function') v._initTargetTile(this.world);
      this.stats.reverses++;
    }
  }
}
