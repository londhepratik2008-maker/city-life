/**
 * contextBuilder — the small situation snapshot sent with every NPC AI
 * request (Phase A2), plus the notable-events log the NPCs react to.
 *
 * buildNpcContext() is pure: Game collects a plain snapshot object each
 * frame/trigger and this module shapes it into the server contract
 * ({ timeOfDay, hour, weather, district, wantedLevel, cash, playerMode,
 * vehicleName, vehicleDamage, recentEvents }). Keeping it decoupled
 * makes the shaping trivially testable headlessly.
 */

export const MAX_RECENT_EVENTS = 5;

export function timeOfDayLabel(hour) {
  const h = ((Math.floor(hour) % 24) + 24) % 24;
  if (h < 5) return 'night';
  if (h < 10) return 'morning';
  if (h < 17) return 'afternoon';
  if (h < 22) return 'evening';
  return 'night';
}

/**
 * @param {object} s snapshot collected by Game:
 *   { hour, weatherKind, districtName, wantedLevel, cash, onFoot,
 *     vehicleName, vehicleDamage, events: [{text, atSec}], nowSec }
 * @returns {object} context block for POST /api/npc (small by design)
 */
export function buildNpcContext(s = {}) {
  const hour = Number.isFinite(s.hour) ? Math.max(0, Math.min(23, Math.floor(s.hour))) : 12;
  const nowSec = Number.isFinite(s.nowSec) ? s.nowSec : 0;
  const events = Array.isArray(s.events) ? s.events : [];
  const recentEvents = events.slice(-MAX_RECENT_EVENTS).map((e) => {
    const text = String(e?.text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!text) return null;
    const age = Number.isFinite(e.atSec) ? Math.max(0, Math.round(nowSec - e.atSec)) : null;
    return age !== null && age > 0 ? `${text} (${age}s ago)` : text;
  }).filter(Boolean);

  const ctx = {
    timeOfDay: timeOfDayLabel(hour),
    hour,
    weather: String(s.weatherKind || 'clear'),
    district: String(s.districtName || 'the city'),
    wantedLevel: Number.isFinite(s.wantedLevel) ? Math.max(0, Math.min(5, Math.floor(s.wantedLevel))) : 0,
    cash: Number.isFinite(s.cash) ? Math.max(0, Math.floor(s.cash)) : 0,
    playerMode: s.onFoot ? 'on foot' : 'driving',
    recentEvents,
  };
  if (!s.onFoot) {
    if (s.vehicleName) ctx.vehicleName = String(s.vehicleName).slice(0, 40);
    if (Number.isFinite(s.vehicleDamage)) ctx.vehicleDamage = Math.max(0, Math.min(100, Math.round(s.vehicleDamage)));
  }
  return ctx;
}

/**
 * Ring buffer of notable player events ("crashed a car", "paid a fine",
 * "wanted level rose", "rain started"…) with game-sim timestamps.
 * Identical texts are de-duplicated within a short window so a crash
 * rumble doesn't flood the log. Session-only by design (not saved);
 * long-term reactions live in per-NPC memory notes instead.
 */
export class NpcEventLog {
  constructor({ max = 20, dedupeWindowSec = 8 } = {}) {
    this.max = max;
    this.dedupeWindowSec = dedupeWindowSec;
    this.events = []; // [{text, atSec}]
  }

  log(text, nowSec = 0) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 90);
    if (!clean) return null;
    const last = this.events[this.events.length - 1];
    if (last && last.text === clean && nowSec - last.atSec < this.dedupeWindowSec) return last;
    const entry = { text: clean, atSec: nowSec };
    this.events.push(entry);
    if (this.events.length > this.max) this.events = this.events.slice(-this.max);
    return entry;
  }

  /** Last `max` events as plain {text, atSec} copies (for the builder). */
  recent(max = MAX_RECENT_EVENTS) {
    return this.events.slice(-max).map((e) => ({ ...e }));
  }

  clear() { this.events = []; }
}
