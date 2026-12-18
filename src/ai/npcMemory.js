/**
 * npcMemory — per-NPC long-term memory for the AI conversation system
 * (Phase A2). Pure data/logic, no DOM, no fetch: the client AI service
 * (Phase A3) feeds it server replies and Game feeds it meetings.
 *
 * Per NPC: trust (0-100), current mood, last seen, times met, the last
 * 6 conversation messages, up to 8 short memory notes, and a compacted
 * summary (built every 12 turns when the budget allows the extra call).
 * Everything serializes into the save's `npcAi` field (save v3).
 */
import { MAIN_NPC_IDS, getMainNpcProfile } from './npcProfiles.js';

export const AI_MOODS = [
  'neutral', 'happy', 'excited', 'amused', 'grateful',
  'annoyed', 'angry', 'scared', 'suspicious', 'sad',
];
export const MAX_HISTORY = 6;
export const MAX_NOTES = 8;
export const COMPACT_EVERY_TURNS = 12;
export const MEMORY_VERSION = 1;

/** Profile baseline words -> AI mood enum ('calm'/'tired' read as neutral). */
export function normalizeMood(word) {
  if (AI_MOODS.includes(word)) return word;
  return 'neutral';
}

function clampText(value, max) {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max) : s;
}

function defaultEntry(npcId) {
  const profile = getMainNpcProfile(npcId);
  return {
    trust: 0,
    mood: normalizeMood(profile?.baselineMood),
    lastSeenAt: null,
    timesMet: 0,
    history: [], // [{role:'player'|'npc', text}]
    notes: [], // string[], max MAX_NOTES
    summary: null, // compacted 2-3 sentence summary or null
    turnCount: 0,
    turnsSinceCompact: 0,
  };
}

function sanitizeEntry(npcId, raw) {
  const out = defaultEntry(npcId);
  if (!raw || typeof raw !== 'object') return out;
  out.trust = Number.isFinite(raw.trust) ? Math.max(0, Math.min(100, Math.round(raw.trust))) : 0;
  out.mood = normalizeMood(raw.mood);
  out.lastSeenAt = Number.isFinite(raw.lastSeenAt) ? raw.lastSeenAt : null;
  out.timesMet = Number.isFinite(raw.timesMet) ? Math.max(0, Math.floor(raw.timesMet)) : 0;
  if (Array.isArray(raw.history)) {
    out.history = raw.history.slice(-MAX_HISTORY)
      .map((m) => ({ role: m?.role === 'npc' ? 'npc' : 'player', text: clampText(m?.text, 200) }))
      .filter((m) => m.text);
  }
  if (Array.isArray(raw.notes)) {
    out.notes = raw.notes.slice(-MAX_NOTES).map((n) => clampText(n, 100)).filter(Boolean);
  }
  out.summary = raw.summary ? clampText(raw.summary, 300) : null;
  out.turnCount = Number.isFinite(raw.turnCount) ? Math.max(0, Math.floor(raw.turnCount)) : 0;
  out.turnsSinceCompact = Number.isFinite(raw.turnsSinceCompact)
    ? Math.max(0, Math.floor(raw.turnsSinceCompact)) : out.turnCount % COMPACT_EVERY_TURNS;
  return out;
}

/** Validate/repair a serialized npcAi blob (null-safe, save migrations). */
export function sanitizeNpcAiData(raw) {
  const out = { version: MEMORY_VERSION, entries: {} };
  if (raw && typeof raw === 'object' && raw.entries && typeof raw.entries === 'object') {
    for (const id of MAIN_NPC_IDS) {
      if (raw.entries[id]) out.entries[id] = sanitizeEntry(id, raw.entries[id]);
    }
  }
  return out;
}

export class NpcMemoryStore {
  constructor(serialized = null) {
    this.entries = new Map();
    if (serialized) this.load(serialized);
  }

  get(npcId) {
    if (!getMainNpcProfile(npcId)) return null;
    if (!this.entries.has(npcId)) this.entries.set(npcId, defaultEntry(npcId));
    return this.entries.get(npcId);
  }

  /** Record that the player met/approached this NPC again. */
  recordMeeting(npcId, nowMs = Date.now()) {
    const e = this.get(npcId);
    if (!e) return null;
    e.timesMet++;
    e.lastSeenAt = nowMs;
    return e;
  }

  /** Append one conversation message, keeping only the last 6. */
  pushHistory(npcId, role, text) {
    const e = this.get(npcId);
    const clean = clampText(text, 200);
    if (!e || !clean) return e;
    e.history.push({ role: role === 'npc' ? 'npc' : 'player', text: clean });
    if (e.history.length > MAX_HISTORY) e.history = e.history.slice(-MAX_HISTORY);
    return e;
  }

  /** Add a memory note (deduped, newest last, capped at MAX_NOTES). */
  addNote(npcId, note) {
    const e = this.get(npcId);
    const clean = clampText(note, 100);
    if (!e || !clean || e.notes.includes(clean)) return e;
    e.notes.push(clean);
    if (e.notes.length > MAX_NOTES) e.notes = e.notes.slice(-MAX_NOTES);
    return e;
  }

  setMood(npcId, mood) {
    const e = this.get(npcId);
    if (e) e.mood = normalizeMood(mood);
    return e;
  }

  adjustTrust(npcId, delta) {
    const e = this.get(npcId);
    if (e) e.trust = Math.max(0, Math.min(100, e.trust + (Number(delta) || 0)));
    return e;
  }

  /**
   * Apply one validated server reply: trust_delta, mood, memory_note.
   * Returns { entry, shouldCompact } — shouldCompact fires every
   * COMPACT_EVERY_TURNS turns (the caller may spend one extra compact
   * call when the daily budget allows; see docs/AI-NPC-SYSTEM.md).
   */
  applyReply(npcId, reply) {
    const e = this.get(npcId);
    if (!e || !reply) return { entry: e, shouldCompact: false };
    const delta = Number.isFinite(reply.trust_delta)
      ? Math.max(-3, Math.min(3, Math.round(reply.trust_delta))) : 0;
    this.adjustTrust(npcId, delta);
    if (reply.mood) e.mood = normalizeMood(reply.mood);
    if (reply.memory_note) this.addNote(npcId, reply.memory_note);
    if (reply.line) this.pushHistory(npcId, 'npc', reply.line);
    e.turnCount++;
    e.turnsSinceCompact++;
    const shouldCompact = e.turnsSinceCompact >= COMPACT_EVERY_TURNS && (e.notes.length > 0 || !!e.summary);
    return { entry: e, shouldCompact };
  }

  /** Store a compacted summary and clear the raw notes (post-compaction). */
  markCompacted(npcId, summary) {
    const e = this.get(npcId);
    if (!e) return e;
    const clean = clampText(summary, 300);
    e.summary = clean || e.summary;
    e.notes = [];
    e.turnsSinceCompact = 0;
    return e;
  }

  /**
   * Memory block sent to the server: trust/mood/timesMet, last 6 history
   * messages, notes (with the compacted summary last when present).
   */
  snapshotForServer(npcId) {
    const e = this.get(npcId);
    if (!e) return { trust: 0, mood: 'neutral', timesMet: 0, history: [], notes: [] };
    const notes = [...e.notes];
    if (e.summary) notes.push(e.summary);
    return {
      trust: e.trust,
      mood: e.mood,
      timesMet: e.timesMet,
      lastSeenAt: e.lastSeenAt,
      history: e.history.slice(-MAX_HISTORY).map((m) => ({ role: m.role, text: m.text })),
      notes: notes.slice(-MAX_NOTES),
    };
  }

  serialize() {
    const entries = {};
    for (const [id, e] of this.entries) entries[id] = JSON.parse(JSON.stringify(e));
    return { version: MEMORY_VERSION, entries };
  }

  load(serialized) {
    const clean = sanitizeNpcAiData(serialized);
    this.entries = new Map(Object.entries(clean.entries));
    return this;
  }
}
