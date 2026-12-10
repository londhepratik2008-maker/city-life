/**
 * TimeOfDayManager — lightweight city clock for population tuning.
 *
 * There was no pre-existing time system, so this is deliberately minimal:
 * a 24h clock advancing in real time (default: full day = 18 minutes)
 * whose only job is shaping traffic density per district (Phase 5 §4).
 * It does not drive lighting/rendering.
 *
 * Phases: morning 05–10, afternoon 10–17, evening 17–22, night otherwise.
 */
export const TIME_PROFILES = {
  morning: {
    downtown: 1.15, residential: 1.35, entertainment: 0.85, industrial: 1.0,
    park: 0.9, beach: 0.8, outer: 0.9, default: 1.0,
  },
  afternoon: {
    downtown: 1.0, residential: 1.0, entertainment: 1.05, industrial: 1.0,
    park: 1.0, beach: 1.0, outer: 1.0, default: 1.0,
  },
  evening: {
    downtown: 1.3, residential: 0.8, entertainment: 1.45, industrial: 0.85,
    park: 0.7, beach: 1.1, outer: 0.8, default: 1.0,
  },
  night: {
    downtown: 0.6, residential: 0.35, entertainment: 0.7, industrial: 0.4,
    park: 0.25, beach: 0.3, outer: 0.3, default: 0.45,
  },
};

export class TimeOfDayManager {
  constructor({ dayLengthSeconds = 1080, startHour = 8 } = {}) {
    this.dayLengthSeconds = Math.max(60, dayLengthSeconds);
    this.startHour = startHour;
    this.elapsed = 0;
    this.hour = startHour;
  }

  update(dt) {
    this.elapsed += Math.max(0, dt || 0);
    this.hour = (this.startHour + (this.elapsed * 24) / this.dayLengthSeconds) % 24;
    return this.hour;
  }

  phase() {
    const h = this.hour;
    if (h >= 5 && h < 10) return 'morning';
    if (h >= 10 && h < 17) return 'afternoon';
    if (h >= 17 && h < 22) return 'evening';
    return 'night';
  }

  isNight() {
    return this.phase() === 'night';
  }

  /** Density multiplier for a district key right now. */
  factorFor(districtKey) {
    const profile = TIME_PROFILES[this.phase()];
    return profile[districtKey] ?? profile.default ?? 1;
  }

  /** "HH:MM" for debug overlays. */
  format() {
    const h = Math.floor(this.hour);
    const m = Math.floor((this.hour - h) * 60);
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  /** Jump the clock (tests/debug). */
  setHour(hour) {
    const target = ((hour % 24) + 24) % 24;
    let delta = target - this.startHour;
    if (delta < 0) delta += 24;
    this.elapsed = (delta / 24) * this.dayLengthSeconds;
    this.hour = target;
  }
}
