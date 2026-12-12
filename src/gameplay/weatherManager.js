/**
 * WeatherManager (Phase 11) — dynamic weather layered on the EXISTING
 * TimeOfDayManager clock (no second time system). Weather rolls every
 * 90–240s with hour/district-weighted chances (morning fog, industrial
 * rain bias, beach mist), intensities ease in/out, and ground wetness
 * lags behind rain (rises while raining, dries slowly after) so roads
 * stay glossy after a shower passes.
 */

export const WeatherKind = Object.freeze({
  CLEAR: 'clear',
  RAIN: 'rain',
  STORM: 'storm',
  FOG: 'fog',
});

const clamp01 = (n) => Math.max(0, Math.min(1, n));
const smooth = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t); };

/**
 * Lighting factors for an hour of day (0..24): night full between
 * ~20h–5h, dawn ramp 5–7h, dusk ramp 17–19.5h. Renderer/Game share this
 * instead of duplicating hour thresholds.
 */
export function lightingAt(hour) {
  const h = ((hour % 24) + 24) % 24;
  // Night: rises 19→20.5, falls 4.5→6.5
  let night = 0;
  if (h >= 20.5 || h < 4.5) night = 1;
  else if (h >= 19) night = smooth((h - 19) / 1.5);
  else if (h < 6.5) night = 1 - smooth((h - 4.5) / 2);
  const dawn = h >= 5 && h < 8 ? Math.sin(((h - 5) / 3) * Math.PI) : 0;
  const dusk = h >= 16.5 && h < 20 ? Math.sin(((h - 16.5) / 3.5) * Math.PI) : 0;
  // Classic Expansion named presentation phases (noon / sunset / dusk):
  // continuous factors so the tint can crossfade without popping.
  const noon = h >= 10.5 && h < 15.5 ? Math.sin(((h - 10.5) / 5) * Math.PI) : 0;
  const sunset = h >= 17 && h < 19.8 ? Math.sin(((h - 17) / 2.8) * Math.PI) : 0;
  let phase = 'afternoon';
  if (h >= 19.8 && h < 21) phase = 'dusk'; // twilight window before full night
  else if (night > 0.5) phase = 'night';
  else if (h >= 5 && h < 8.5) phase = 'dawn';
  else if (h >= 17) phase = 'sunset';
  else if (h >= 10.5 && h < 15.5) phase = 'noon';
  else if (h >= 8.5 && h < 10.5) phase = 'morning';
  return { night, dawn, dusk, noon, sunset, phase, isNight: night > 0.5 };
}

export class WeatherManager {
  constructor({ rng = Math.random } = {}) {
    this.rng = rng;
    this.kind = WeatherKind.CLEAR;
    this.intensity = 0; // 0..1 current strength of `kind`
    this.targetIntensity = 0;
    this.wetness = 0; // 0..1 ground wetness (lags rain)
    this.timer = 40 + rng() * 60; // first roll comes fairly soon
    this.thunderFlash = 0; // 0..1 lightning flash envelope (storm)
    this._thunderCd = 0;
  }

  _roll(hour, districtKey) {
    const r = this.rng;
    const morning = hour >= 5 && hour < 9.5;
    const evening = hour >= 17 && hour < 21;
    // Base weights (clear dominant), then contextual biases.
    let wClear = 58;
    let wRain = 20;
    let wStorm = evening ? 6 : 2;
    let wFog = morning ? 18 : 5;
    if (districtKey === 'beach' || districtKey === 'waterfront') wFog += morning ? 14 : 6;
    if (districtKey === 'industrial' || districtKey === 'docks') { wRain += 7; wClear -= 6; }
    if (districtKey === 'park') wClear += 8;
    if (hour >= 22 || hour < 4) { wRain += 3; wFog += 3; }
    const total = wClear + wRain + wStorm + wFog;
    let roll = r() * total;
    const pick = (weight, kind, lo, hi) => {
      roll -= weight;
      if (roll <= 0) {
        this.kind = kind;
        this.targetIntensity = kind === WeatherKind.CLEAR ? 0 : lo + r() * (hi - lo);
        return true;
      }
      return false;
    };
    if (pick(wClear, WeatherKind.CLEAR, 0, 0)) return;
    if (pick(wRain, WeatherKind.RAIN, 0.35, 0.8)) return;
    if (pick(wStorm, WeatherKind.STORM, 0.55, 1)) return;
    pick(wFog, WeatherKind.FOG, 0.4, 0.95);
  }

  /** Force a weather state (tests/debug/tools). */
  setKind(kind, intensity = 1) {
    this.kind = Object.values(WeatherKind).includes(kind) ? kind : WeatherKind.CLEAR;
    this.targetIntensity = this.kind === WeatherKind.CLEAR ? 0 : Math.max(0, Math.min(1, intensity));
    this.intensity = this.targetIntensity;
    if (this.kind === WeatherKind.RAIN || this.kind === WeatherKind.STORM) this.wetness = Math.max(this.wetness, 0.6);
  }

  update(dt, hour, districtKey = 'default') {
    this.timer -= dt;
    if (this.timer <= 0) {
      this._roll(hour, districtKey);
      this.timer = 90 + this.rng() * 150;
    }
    // Ease intensity toward target (weather fronts arrive/leave gradually).
    const rate = this.targetIntensity > this.intensity ? 0.12 : 0.05; // per second
    this.intensity += Math.max(-rate * dt, Math.min(rate * dt, this.targetIntensity - this.intensity));
    // Wetness lags: soaks up while raining, dries slowly in clear weather.
    const raining = (this.kind === WeatherKind.RAIN || this.kind === WeatherKind.STORM) ? this.intensity : 0;
    if (raining > this.wetness) this.wetness = Math.min(raining, this.wetness + dt * 0.1);
    else this.wetness = Math.max(raining, this.wetness - dt * 0.02);
    // Lightning flashes during storms.
    this._thunderCd -= dt;
    if (this.kind === WeatherKind.STORM && this.intensity > 0.4 && this._thunderCd <= 0) {
      this.thunderFlash = 0.7 + this.rng() * 0.3;
      this._thunderCd = 2.5 + this.rng() * 6;
    }
    this.thunderFlash = Math.max(0, this.thunderFlash - dt * 3);
    return this.getState();
  }

  getState() {
    const rainAmt = (this.kind === WeatherKind.RAIN || this.kind === WeatherKind.STORM) ? this.intensity : 0;
    const fogAmt = this.kind === WeatherKind.FOG ? this.intensity : 0;
    return {
      kind: this.kind,
      intensity: this.intensity,
      rain: rainAmt,
      storm: this.kind === WeatherKind.STORM ? this.intensity : 0,
      fog: fogAmt,
      wetness: this.wetness,
      thunderFlash: this.thunderFlash,
      // Derived gameplay factors.
      trafficSpeedFactor: Math.max(0.55, 1 - rainAmt * 0.28 - fogAmt * 0.18),
      pedDensityScale: Math.max(0.35, 1 - rainAmt * 0.5 - fogAmt * 0.15),
      visibility: Math.max(0.25, 1 - fogAmt * 0.7),
    };
  }
}

/**
 * Business hours by location kind (Phase 11 schedules). Hours are
 * [open, close) in clock hours; close <= open wraps past midnight.
 * null = always open.
 */
export const BUSINESS_HOURS = Object.freeze({
  gas: null,
  garage: [8, 20],
  hospital: null,
  restaurant: [7, 23],
  dealership: [9, 19],
  safehouse: null,
  parking: null,
  station: null,
  shop: [9, 21],
  building: [8, 22],
});

export function isBusinessOpen(kind, hour) {
  const range = BUSINESS_HOURS[kind];
  if (!range) return true;
  const [open, close] = range;
  const h = ((hour % 24) + 24) % 24;
  return close > open ? (h >= open && h < close) : (h >= open || h < close);
}

export function businessLabel(kind, hour) {
  const range = BUSINESS_HOURS[kind];
  if (!range) return 'Open 24h';
  const fmt = (n) => `${String(n).padStart(2, '0')}:00`;
  return isBusinessOpen(kind, hour) ? `Open · ${fmt(range[0])}–${fmt(range[1])}` : `Closed · opens ${fmt(range[0])}`;
}
