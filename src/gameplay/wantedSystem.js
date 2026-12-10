import { CONFIG } from '../core/config.js';

/**
 * Wanted level system (Phase 4).
 *
 * Event-based heat model: gameplay systems call `reportEvent(type, opts)`
 * (e.g. traffic collisions) and heat accumulates per the configurable
 * thresholds in CONFIG.wanted. Repeated incidents inside the streak
 * window escalate the gain. Heat decays gradually only after a grace
 * period with neither new events nor police detection ("avoiding
 * detection"). New event types can be added via CONFIG.wanted.events
 * without touching this class.
 */
export class WantedSystem {
  constructor() {
    this.cfg = CONFIG.wanted;
    this.heat = 0;
    this.level = 0;
    this._sinceEvent = Infinity;
    this._undetected = Infinity;
    this._decayAccum = 0;
    this._streak = 0;
    this._cooldowns = new Map(); // event type -> seconds remaining
    this.onLevelChanged = null; // optional callback (newLevel, oldLevel)
  }

  /** Level for a given heat value. */
  levelForHeat(heat) {
    const t = this.cfg.heatThresholds;
    let lv = 0;
    for (let i = 0; i < t.length && i <= this.cfg.maxLevel; i++) {
      if (heat >= t[i]) lv = i;
    }
    return lv;
  }

  /**
   * Report a gameplay event (e.g. 'collideTraffic').
   * opts.intensity scales the heat gain (default 1).
   * Returns { counted, heatGained, level, levelChanged }.
   */
  reportEvent(type, opts = {}) {
    const def = this.cfg.events[type];
    if (!def) return { counted: false, heatGained: 0, level: this.level, levelChanged: false };
    const cd = this._cooldowns.get(type) || 0;
    if (cd > 0) return { counted: false, heatGained: 0, level: this.level, levelChanged: false };
    this._cooldowns.set(type, def.cooldown || 0);

    // Repeat incidents inside the streak window escalate.
    this._streak = this._sinceEvent <= this.cfg.streakWindow ? this._streak + 1 : 0;
    const intensity = Math.max(0.25, Math.min(3, opts.intensity ?? 1));
    const streakBonus = Math.min(this._streak, 3) * 0.5;
    const gained = (def.heat * intensity) + streakBonus;

    const oldLevel = this.level;
    this.heat += gained;
    this._sinceEvent = 0;
    this._undetected = 0;
    this._decayAccum = 0;
    this.level = this.levelForHeat(this.heat);
    const levelChanged = this.level !== oldLevel;
    if (levelChanged && this.onLevelChanged) this.onLevelChanged(this.level, oldLevel);
    return { counted: true, heatGained: gained, level: this.level, levelChanged };
  }

  /**
   * Advance timers. `detected` = any police unit currently has sight of
   * the player. Heat decays -1 per decayInterval once both the since-
   * event and undetected timers exceed decayDelay.
   * Returns { levelChanged }.
   */
  update(dt, { detected = false } = {}) {
    for (const [k, v] of this._cooldowns) {
      const nv = v - dt;
      if (nv <= 0) this._cooldowns.delete(k);
      else this._cooldowns.set(k, nv);
    }
    this._sinceEvent += dt;
    this._undetected = detected ? 0 : this._undetected + dt;

    const oldLevel = this.level;
    if (
      this.heat > 0 &&
      this._sinceEvent > this.cfg.decayDelay &&
      this._undetected > this.cfg.decayDelay
    ) {
      this._decayAccum += dt;
      while (this._decayAccum >= this.cfg.decayInterval && this.heat > 0) {
        this._decayAccum -= this.cfg.decayInterval;
        this.heat = Math.max(0, this.heat - 1);
      }
    } else {
      this._decayAccum = 0;
    }
    this.level = this.levelForHeat(this.heat);
    const levelChanged = this.level !== oldLevel;
    if (levelChanged && this.onLevelChanged) this.onLevelChanged(this.level, oldLevel);
    return { levelChanged };
  }

  get isWanted() {
    return this.level > 0;
  }

  /**
   * Cheat hook (typed code): drop the wanted level by `steps` (default 1),
   * setting heat to the bottom of the new level so further decay/escalation
   * behaves normally. Returns true if the level actually decreased.
   */
  decreaseLevel(steps = 1) {
    if (this.level <= 0) return false;
    const oldLevel = this.level;
    const newLevel = Math.max(0, this.level - Math.max(1, Math.floor(steps)));
    this.heat = this.cfg.heatThresholds[newLevel] ?? 0;
    this.level = this.levelForHeat(this.heat);
    this._streak = 0;
    this._decayAccum = 0;
    this._sinceEvent = 0;
    this._undetected = 0;
    if (this.level !== oldLevel && this.onLevelChanged) {
      this.onLevelChanged(this.level, oldLevel);
    }
    return this.level < oldLevel;
  }

  /** Reset heat (debug / new-game hooks). */
  clear() {
    const oldLevel = this.level;
    this.heat = 0;
    this.level = 0;
    this._sinceEvent = Infinity;
    this._undetected = Infinity;
    this._decayAccum = 0;
    this._streak = 0;
    this._cooldowns.clear();
    if (oldLevel !== 0 && this.onLevelChanged) this.onLevelChanged(0, oldLevel);
  }
}
