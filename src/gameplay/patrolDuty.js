/**
 * PatrolDuty (Phase 8) — police-station patrol mission: drive through a
 * sequence of checkpoints for cash. Pure logic (no DOM/world building);
 * Game supplies checkpoint points and consumes events.
 */
export const PATROL_REWARD_PER_POINT = 120;
export const PATROL_COMPLETE_BONUS = 200;
export const PATROL_ARRIVE_RADIUS = 64;

export class PatrolDuty {
  constructor() {
    this.active = false;
    this.points = []; // [{x,y}]
    this.index = 0;
    this.totalEarned = 0;
  }

  start(points) {
    this.points = (points || []).filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
    this.index = 0;
    this.active = this.points.length > 0;
    this.totalEarned = 0;
    return this.active;
  }

  cancel() {
    this.active = false;
    this.points = [];
    this.index = 0;
  }

  get current() { return this.active ? this.points[this.index] || null : null; }
  get remaining() { return this.active ? this.points.length - this.index : 0; }

  /** Returns {event:'checkpoint'|'complete'|null, reward} for this tick. */
  update(px, py) {
    if (!this.active) return { event: null, reward: 0 };
    const p = this.current;
    if (!p) { this.active = false; return { event: null, reward: 0 }; }
    if (Math.hypot(p.x - px, p.y - py) > PATROL_ARRIVE_RADIUS) return { event: null, reward: 0 };
    this.index++;
    this.totalEarned += PATROL_REWARD_PER_POINT;
    if (this.index >= this.points.length) {
      this.active = false;
      this.totalEarned += PATROL_COMPLETE_BONUS;
      return { event: 'complete', reward: PATROL_REWARD_PER_POINT + PATROL_COMPLETE_BONUS };
    }
    return { event: 'checkpoint', reward: PATROL_REWARD_PER_POINT };
  }

  marker() {
    const p = this.current;
    return p ? { x: p.x, y: p.y, phase: 'checkpoint' } : null;
  }
}
