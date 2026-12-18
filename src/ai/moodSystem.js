/**
 * moodSystem — per-NPC mood/emotion simulation (Phase A4).
 *
 * Each main NPC carries a mood (the AI_MOODS enum) plus an intensity
 * (1-3). Mood moves with:
 *  - server replies (mood + trust_delta from the structured response),
 *  - notable events (insults, crashes, wanted rises, fines, rain),
 *  - live context (wanted level, weather, very recent game events),
 * and slowly decays back to the profile baseline (30 s grace, then one
 * intensity step every 15 s) unless re-triggered.
 *
 * The memory store stays the persistence source of truth: this system
 * writes mood changes through to it (memory.mood is what gets saved and
 * sent to the server) and keeps only the decay bookkeeping in-session.
 * PedestrianManager reads ped.aiMood (synced by Game each frame for
 * nearby mains) for behaviour: scared NPCs step away, angry ones stand
 * firm. Renderer draws ped.aiEmote as the emote bubble.
 */
import { normalizeMood } from './npcMemory.js';

export const MOOD_DECAY_AFTER_SEC = 30;
export const MOOD_DECAY_STEP_SEC = 15;

/**
 * Contextual mood every frame (pure): returns {mood, intensity} or null
 * when the situation gives no override. Recent-events strings come from
 * buildNpcContext() ("crashed a car (12s ago)").
 */
export function contextMoodFor(npcId, context = {}) {
  const wanted = context.wantedLevel || 0;
  const weather = String(context.weather || '').toLowerCase();
  const eventsText = (context.recentEvents || []).join(' ').toLowerCase();

  if (wanted >= 3) {
    if (npcId === 'diego') return { mood: 'angry', intensity: 3 };
    if (npcId === 'sofia') return { mood: 'scared', intensity: 3 };
    if (npcId === 'maya') return { mood: 'annoyed', intensity: 1 };
  } else if (wanted >= 1) {
    if (npcId === 'diego') return { mood: 'suspicious', intensity: 2 };
    if (npcId === 'sofia') return { mood: 'scared', intensity: 2 };
  }

  if (/explosion|crashed|crash/.test(eventsText)) {
    if (npcId === 'sofia') return { mood: 'scared', intensity: 3 };
    if (npcId === 'maya') return { mood: 'annoyed', intensity: 2 };
    if (npcId === 'tomas') return { mood: 'amused', intensity: 1 };
  }

  if (eventsText.includes('paid a fine') && npcId === 'diego') {
    return { mood: 'grateful', intensity: 1 };
  }

  if (weather === 'rain' || weather === 'storm') {
    if (npcId === 'arjun') return { mood: 'annoyed', intensity: 2 };
    if (npcId === 'sofia') return { mood: 'sad', intensity: 1 };
  }

  return null;
}

/** Discrete notable-event triggers (pure): kind -> {mood, intensity} | null. */
export function eventMoodFor(npcId, kind) {
  switch (kind) {
    case 'insult':
      return npcId === 'diego' ? { mood: 'angry', intensity: 3 } : { mood: 'annoyed', intensity: 2 };
    case 'crash':
      if (npcId === 'sofia') return { mood: 'scared', intensity: 3 };
      if (npcId === 'maya') return { mood: 'annoyed', intensity: 2 };
      if (npcId === 'tomas') return { mood: 'amused', intensity: 1 };
      return null;
    case 'wanted-rise':
      if (npcId === 'diego') return { mood: 'suspicious', intensity: 2 };
      if (npcId === 'sofia') return { mood: 'scared', intensity: 2 };
      return null;
    case 'fine-paid':
      return npcId === 'diego' ? { mood: 'grateful', intensity: 1 } : null;
    case 'rain-start':
      return npcId === 'arjun' ? { mood: 'annoyed', intensity: 2 } : null;
    default:
      return null;
  }
}

export class MoodSystem {
  constructor(memory = null) {
    this.memory = memory;
    this._state = new Map(); // npcId -> {mood, intensity, sinceSec, lastDecaySec}
  }

  baselineMood(profile) {
    return normalizeMood(profile?.baselineMood);
  }

  _entry(npcId, profile) {
    if (!this._state.has(npcId)) {
      const remembered = this.memory?.get(npcId)?.mood;
      this._state.set(npcId, {
        mood: remembered ? normalizeMood(remembered) : this.baselineMood(profile),
        intensity: 1, sinceSec: 0, lastDecaySec: 0,
      });
    }
    return this._state.get(npcId);
  }

  _set(npcId, profile, mood, intensity, nowSec) {
    const e = this._entry(npcId, profile);
    e.mood = normalizeMood(mood);
    e.intensity = Math.max(1, Math.min(3, Math.round(intensity) || 1));
    e.sinceSec = nowSec;
    e.lastDecaySec = nowSec;
    if (this.memory) this.memory.setMood(npcId, e.mood);
    return e.mood;
  }

  getMood(npcId, profile) {
    return this._entry(npcId, profile).mood;
  }

  getIntensity(npcId, profile) {
    return this._entry(npcId, profile).intensity;
  }

  /**
   * Fold a server reply into mood state. Insults (trust_delta <= -2)
   * always land hard; insulting Diego escalates straight to angry.
   */
  noteReply(npcId, profile, reply, nowSec = 0) {
    if (!reply) return this.getMood(npcId, profile);
    const delta = Number.isFinite(reply.trust_delta) ? reply.trust_delta : 0;
    let mood = normalizeMood(reply.mood || this.getMood(npcId, profile));
    let intensity = 1;
    if (delta <= -2) { intensity = 3; if (npcId === 'diego') mood = 'angry'; }
    else if (delta < 0) intensity = 2;
    else if (delta >= 2) intensity = 2;
    return this._set(npcId, profile, mood, intensity, nowSec);
  }

  /** Apply a discrete notable event ('insult'|'crash'|'wanted-rise'|…). */
  noteEvent(npcId, profile, kind, nowSec = 0) {
    const hit = eventMoodFor(npcId, kind);
    if (!hit) return this.getMood(npcId, profile);
    return this._set(npcId, profile, hit.mood, hit.intensity, nowSec);
  }

  /** Apply the live-context override (wanted/weather/recent events). */
  applyContext(npcId, profile, context, nowSec = 0) {
    const hit = contextMoodFor(npcId, context);
    if (!hit) return this.getMood(npcId, profile);
    const e = this._entry(npcId, profile);
    if (hit.mood !== e.mood || hit.intensity > e.intensity) {
      return this._set(npcId, profile, hit.mood, hit.intensity, nowSec);
    }
    return e.mood;
  }

  /**
   * One simulation tick: context overrides first, then decay toward the
   * baseline (30 s grace, then one intensity step every 15 s; intensity
   * 0 restores the baseline mood). Returns the effective mood.
   */
  tick(npcId, profile, context, nowSec = 0) {
    const e = this._entry(npcId, profile);
    this.applyContext(npcId, profile, context, nowSec);
    const baseline = this.baselineMood(profile);
    if (e.mood !== baseline
      && nowSec - e.sinceSec >= MOOD_DECAY_AFTER_SEC
      && nowSec - e.lastDecaySec >= MOOD_DECAY_STEP_SEC) {
      e.intensity--;
      e.lastDecaySec = nowSec;
      if (e.intensity <= 0) {
        e.mood = baseline;
        e.intensity = 1;
        e.sinceSec = nowSec;
        if (this.memory) this.memory.setMood(npcId, baseline);
      }
    }
    return e.mood;
  }

  reset(npcId, profile) {
    this._state.delete(npcId);
    return this.getMood(npcId, profile);
  }
}
