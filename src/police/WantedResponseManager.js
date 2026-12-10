import { CONFIG } from '../core/config.js';

/**
 * WantedResponseManager — event-driven façade over the existing
 * WantedSystem (Phase 4 spec §2). All crime/mission wanted changes flow
 * through here; gameplay systems report named crime events and mission
 * scripts adjust stars via missionAdjust(), instead of poking heat math.
 *
 * Crime definitions live in CONFIG.wanted.events (heat/cooldown per type);
 * aliases map gameplay vocabulary onto system event names.
 */
const CRIME_ALIASES = {
  trafficCollision: 'collideTraffic',
};

export class WantedResponseManager {
  constructor(wanted, cfg = CONFIG.wanted) {
    this.wanted = wanted;
    this.cfg = cfg;
    this._time = 0;
    this._timeAtLevel = 0;
    this._prevLevel = wanted.level;
    this.lastMissionEvent = null;
    this.stats = { crimesReported: 0, crimesCounted: 0, missionAdjusts: 0 };
  }

  /** Report a named crime event. Returns the WantedSystem result. */
  reportCrime(type, opts = {}) {
    const mapped = CRIME_ALIASES[type] || type;
    if (!this.cfg.events[mapped]) {
      return { counted: false, heatGained: 0, level: this.wanted.level, levelChanged: false, unknown: true };
    }
    this.stats.crimesReported++;
    const res = this.wanted.reportEvent(mapped, opts);
    if (res.counted) this.stats.crimesCounted++;
    return res;
  }

  /**
   * Mission-script hook: raise (+) or lower (−) the wanted level by whole
   * stars through the same thresholds the heat system uses.
   */
  missionAdjust(stars) {
    const delta = Math.round(stars || 0);
    if (!delta) return false;
    this.stats.missionAdjusts++;
    if (delta < 0) return this.wanted.decreaseLevel(-delta);
    return this.setLevel(this.wanted.level + delta);
  }

  /** Set an exact wanted level (heat snapped to the level's threshold). */
  setLevel(level) {
    const max = this.cfg.maxLevel ?? 5;
    const target = Math.max(0, Math.min(max, Math.floor(level || 0)));
    const old = this.wanted.level;
    if (target === old) return false;
    if (target < old) return this.wanted.decreaseLevel(old - target);
    this.wanted.heat = Math.max(this.wanted.heat, this.cfg.heatThresholds[target] ?? 0);
    this.wanted.level = this.wanted.levelForHeat(this.wanted.heat);
    if (this.wanted.level !== old && this.wanted.onLevelChanged) {
      this.wanted.onLevelChanged(this.wanted.level, old);
    }
    return this.wanted.level !== old;
  }

  /** Mission lifecycle hook (complete/fail) — extension point for scripts. */
  missionEvent(kind, mission) {
    this.lastMissionEvent = { kind, missionId: mission?.id ?? null, at: this._time };
    return this.lastMissionEvent;
  }

  update(dt) {
    this._time += dt || 0;
    const level = this.wanted.level;
    if (level !== this._prevLevel) {
      this._prevLevel = level;
      this._timeAtLevel = 0;
    } else {
      this._timeAtLevel += dt || 0;
    }
  }

  /** Fraction of the way through the current level's heat band (0..1). */
  heatFraction() {
    const t = this.cfg.heatThresholds;
    const lv = Math.max(0, Math.min((this.cfg.maxLevel ?? 5), this.wanted.level));
    const lo = t[lv] ?? 0;
    const hi = t[lv + 1];
    if (hi === undefined) return 1;
    return Math.max(0, Math.min(1, (this.wanted.heat - lo) / Math.max(0.0001, hi - lo)));
  }

  getSnapshot() {
    return {
      level: this.wanted.level,
      heat: this.wanted.heat,
      timeAtLevel: this._timeAtLevel,
      heatFraction: this.heatFraction(),
      lastMissionEvent: this.lastMissionEvent,
    };
  }
}
