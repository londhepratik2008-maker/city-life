/**
 * npcAiService — browser client for the AI NPC backend (Phase A3).
 *
 * One small service, three sources, always a usable reply:
 *  - "gemini"/"mock": POST /api/npc on the same origin (server/server.mjs)
 *  - "fallback": server unreachable (standalone file:// build, server
 *    down, quota, timeout…) -> a local line from the existing
 *    getAmbientLine seam, shaped like a server reply so callers never
 *    care which source answered. The game never freezes or breaks.
 *
 * Probing: the first request lazily GETs /api/health; an unreachable
 * server (standalone build!) flips the service to fallback mode with a
 * probed flag, so we never hammer a dead endpoint every frame.
 * Requests are serialized through a promise queue and capped locally
 * (per-minute window + daily counter seeded from /api/health limits).
 */
import { getAmbientLine } from '../npcs/NpcCatalog.js';
import { normalizeMood } from './npcMemory.js';

export const AI_SOURCE = Object.freeze({ GEMINI: 'gemini', MOCK: 'mock', FALLBACK: 'fallback' });

const MOOD_SET = new Set([
  'neutral', 'happy', 'excited', 'amused', 'grateful',
  'annoyed', 'angry', 'scared', 'suspicious', 'sad',
]);
const EMOTE_SET = new Set([...MOOD_SET, 'thinking', 'speech']);

/** Client-side mirror of the server validator (never trust the wire). */
export function validateClientReply(raw, fallbackMood = 'neutral') {
  if (!raw || typeof raw !== 'object') return null;
  const line = String(raw.line || '').replace(/\s+/g, ' ').trim();
  if (!line || line.split(/\s+/).length > 30) return null;
  if ((line.match(/[.!?]+(?=\s|$)/g) || []).length > 2) return null;
  const mood = MOOD_SET.has(raw.mood) ? raw.mood : normalizeMood(fallbackMood);
  return {
    line,
    mood,
    emote: EMOTE_SET.has(raw.emote) ? raw.emote : mood,
    trust_delta: Number.isFinite(raw.trust_delta) ? Math.max(-3, Math.min(3, Math.round(raw.trust_delta))) : 0,
    memory_note: String(raw.memory_note || '').replace(/\s+/g, ' ').trim().slice(0, 100),
    ends_conversation: raw.ends_conversation === true,
  };
}

export class NpcAiService {
  /**
   * @param {object} [opts]
   *   fetchFn (injectable for tests), baseUrl ('' = same origin),
   *   timeoutMs, maxPerMinute (client-side cap), memory (NpcMemoryStore),
   *   now() ms clock (injectable), reactionCooldownMs per NPC.
   */
  constructor(opts = {}) {
    this.fetchFn = opts.fetchFn || ((...args) => fetch(...args));
    this.baseUrl = opts.baseUrl || '';
    this.timeoutMs = opts.timeoutMs || 10000;
    this.maxPerMinute = opts.maxPerMinute || 10;
    this.memory = opts.memory || null;
    this.now = opts.now || (() => Date.now());
    this.cooldownMs = opts.reactionCooldownMs ?? 30000;
    this._queue = Promise.resolve();
    this._probed = false;
    this._probePromise = null;
    this.serverMode = null; // 'live' | 'mock' once probed
    this.serverModel = null;
    this.reachable = false;
    this._lastSource = null; // source of the most recent reply: 'gemini' | 'mock' | 'fallback'
    this._minuteStamps = []; // ms timestamps of server requests
    this._dayKey = null;
    this._todayCount = 0;
    this._dailyLimit = 200;
    this._lastReactionAt = new Map(); // npcId -> ms
    this._compacting = new Set();
    // Phase A6: short-lived reply cache (identical situation+memory
    // within the TTL replays instead of spending free-tier budget).
    this._cache = new Map(); // key -> {reply, atMs}
    this.cacheTtlMs = opts.cacheTtlMs ?? 20000;
    this.cacheEnabled = opts.enableCache !== false;
    this.cacheHits = 0;
  }

  _cacheKey(npcId, mode, playerText, context, memSnap) {
    const stableCtx = Object.keys(context || {}).sort()
      .map((k) => `${k}=${JSON.stringify(context[k])}`).join('&');
    return [npcId, mode, mode === 'reply' ? String(playerText).slice(0, 120) : '',
      stableCtx, memSnap?.trust ?? 0, memSnap?.timesMet ?? 0,
      (memSnap?.notes || []).join('|')].join('§');
  }

  _cacheGet(key) {
    if (!this.cacheEnabled) return null;
    const hit = this._cache.get(key);
    if (!hit) return null;
    if (this.now() - hit.atMs > this.cacheTtlMs) { this._cache.delete(key); return null; }
    this.cacheHits++;
    return { ...hit.reply };
  }

  _cachePut(key, reply) {
    if (!this.cacheEnabled) return;
    if (this._cache.size >= 50) this._cache.delete(this._cache.keys().next().value);
    this._cache.set(key, { reply: { ...reply }, atMs: this.now() });
  }

  /** 'live' | 'mock' | 'fallback' — what the panel/HUD status shows.
   *  Reflects the LAST reply's source, so a fallback line is never labelled
   *  AI LIVE (the two systems must not appear to clash in the UI). */
  get status() {
    if (this._lastSource === AI_SOURCE.FALLBACK) return 'fallback';
    if (!this.reachable) return 'fallback';
    return this.serverMode === 'live' ? 'live' : 'mock';
  }

  statusLabel() {
    if (this.status === 'live') return `AI LIVE${this.serverModel ? ` · ${this.serverModel}` : ''}`;
    if (this.status === 'mock') return 'AI MOCK · offline demo';
    return this._lastSource === AI_SOURCE.FALLBACK
      ? 'AI FALLBACK · local lines'
      : 'AI FALLBACK · no server';
  }

  /** Requests made today (client counter) + the configured daily cap. */
  dailyUsage() {
    this.#rollDay();
    return { today: this._todayCount, limit: this._dailyLimit };
  }

  #rollDay() {
    const key = new Date(this.now()).toISOString().slice(0, 10);
    if (key !== this._dayKey) { this._dayKey = key; this._todayCount = 0; }
  }

  #minuteOk() {
    const t = this.now();
    this._minuteStamps = this._minuteStamps.filter((s) => t - s < 60000);
    return this._minuteStamps.length < this.maxPerMinute;
  }

  #spend() {
    this._minuteStamps.push(this.now());
    this.#rollDay();
    this._todayCount++;
  }

  /**
   * Probe /api/health once (cached). Resolves true when the server is
   * reachable. In the standalone file:// build this fails fast and the
   * service stays in fallback mode for the session.
   */
  async probe() {
    if (this._probed) return this.reachable;
    if (this._probePromise) return this._probePromise;
    // Standalone build (file:// or any non-http origin): there is no server
    // origin to probe — stay in fallback mode without firing a doomed fetch
    // (keeps the console clean).
    if (typeof location !== 'undefined' && location.protocol !== 'http:' && location.protocol !== 'https:') {
      this._probed = true;
      this.reachable = false;
      return false;
    }
    this._probePromise = (async () => {
      try {
        const res = await this.#fetchWithTimeout(`${this.baseUrl}/api/health`);
        if (!res || !res.ok) throw new Error('unhealthy');
        const health = await res.json();
        this.reachable = true;
        this.serverMode = health.mode === 'live' ? 'live' : 'mock';
        this.serverModel = health.model || null;
        if (health.limits?.maxPerDay) this._dailyLimit = health.limits.maxPerDay;
      } catch {
        this.reachable = false;
        this.serverMode = null;
      } finally {
        this._probed = true;
        this._probePromise = null;
      }
      return this.reachable;
    })();
    return this._probePromise;
  }

  /** Force a re-probe (e.g. after the user starts the server). */
  reprobe() {
    this._probed = false;
    this.reachable = false;
    return this.probe();
  }

  /** A real request failed: forget the cached probe so the NEXT request
   *  re-checks /api/health (recovers automatically when the server returns,
   *  and the status flips to FALLBACK immediately instead of claiming LIVE). */
  _markUnreachable() {
    this.reachable = false;
    this._probed = false;
  }

  async #fetchWithTimeout(url, options = {}) {
    let signal = options.signal;
    let timer = null;
    if (typeof AbortController !== 'undefined' && !signal) {
      const ctrl = new AbortController();
      signal = ctrl.signal;
      timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    }
    try {
      return await this.fetchFn(url, { ...options, signal });
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Local fallback reply shaped like a server reply. */
  fallbackReply(personality, context = {}, moodHint = 'neutral') {
    const line = getAmbientLine(personality, {
      wantedLevel: context.wantedLevel || 0,
      isNight: context.timeOfDay === 'night',
      onFoot: context.playerMode !== 'driving',
    });
    const mood = normalizeMood(moodHint);
    return {
      line, mood, emote: mood, trust_delta: 0, memory_note: '', ends_conversation: false,
      source: AI_SOURCE.FALLBACK,
    };
  }

  /** Per-NPC reaction cooldown (default 30 s real time). */
  reactionReady(npcId) {
    const last = this._lastReactionAt.get(npcId);
    return last === undefined || this.now() - last >= this.cooldownMs;
  }

  markReaction(npcId) {
    this._lastReactionAt.set(npcId, this.now());
  }

  /**
   * One NPC AI request. Never rejects for expected failures: resolves
   * { ...validatedReply, source } from the server, or a fallback reply.
   * mode: 'reaction' | 'reply' | 'compact'.
   */
  request({ npcId, profile, mode = 'reaction', playerText = '', context = {}, memorySnapshot = null }) {
    const run = async () => {
      const memSnap = memorySnapshot
        || (this.memory ? this.memory.snapshotForServer(npcId) : { trust: 0, mood: 'neutral', timesMet: 0, history: [], notes: [] });
      const fallbackMood = memSnap.mood || profile?.baselineMood || 'neutral';
      const fallback = () => {
        if (mode === 'compact') return null;
        this._lastSource = AI_SOURCE.FALLBACK;
        const r = this.fallbackReply(profile?.personality || 'calm', context, fallbackMood);
        return { ...r, source: AI_SOURCE.FALLBACK };
      };
      const cacheKey = this._cacheKey(npcId, mode, playerText, context, memSnap);
      const cached = this._cacheGet(cacheKey);
      if (cached) { this._lastSource = cached.source || null; return cached; }
      const reachable = await this.probe();
      if (!reachable) return fallback();
      this.#rollDay();
      if (this._todayCount >= this._dailyLimit || !this.#minuteOk()) return fallback();
      let res;
      try {
        this.#spend();
        res = await this.#fetchWithTimeout(`${this.baseUrl}/api/npc`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            npcId, mode,
            ...(mode === 'reply' ? { playerText: String(playerText).slice(0, 120) } : {}),
            context, memory: memSnap,
          }),
        });
      } catch {
        if (mode !== 'compact') this._markUnreachable();
        return fallback();
      }
      if (!res || !res.ok) {
        if (mode !== 'compact') this._markUnreachable();
        return fallback();
      }
      let json;
      try { json = await res.json(); } catch { return fallback(); }
      const validated = mode === 'compact'
        ? validateCompactClient(json?.reply, fallbackMood)
        : validateClientReply(json?.reply, fallbackMood);
      if (!validated) {
        if (mode !== 'compact') this._markUnreachable();
        return fallback();
      }
      const sourced = { ...validated, source: json.source === 'mock' ? AI_SOURCE.MOCK : AI_SOURCE.GEMINI };
      this._lastSource = sourced.source;
      this._cachePut(cacheKey, sourced);
      return sourced;
    };
    // Serialize: one in-flight NPC request at a time (free-tier friendly,
    // and replies can never arrive out of order in the panel).
    const result = this._queue.then(run, run);
    this._queue = result.catch(() => {});
    return result;
  }

  /** Convenience: a reactive first line from this NPC. */
  async reaction(npcId, profile, context) {
    const reply = await this.request({ npcId, profile, mode: 'reaction', context });
    this.markReaction(npcId);
    return reply;
  }

  /** Convenience: reply to the player's one line. Applies memory + compaction. */
  async reply(npcId, profile, playerText, context) {
    if (this.memory) this.memory.pushHistory(npcId, 'player', playerText);
    const reply = await this.request({ npcId, profile, mode: 'reply', playerText, context });
    if (reply && this.memory) {
      const { shouldCompact } = this.memory.applyReply(npcId, reply);
      if (shouldCompact) this.#maybeCompact(npcId, profile);
    }
    return reply;
  }

  /** Fire-and-forget compaction (one extra call, only when reachable). */
  #maybeCompact(npcId, profile) {
    if (this._compacting.has(npcId) || !this.memory) return;
    this._compacting.add(npcId);
    this.request({ npcId, profile, mode: 'compact' })
      .then((compacted) => {
        if (compacted?.line) this.memory.markCompacted(npcId, compacted.line);
      })
      .catch(() => {})
      .finally(() => this._compacting.delete(npcId));
  }
}

function validateCompactClient(raw, fallbackMood) {
  if (!raw || typeof raw !== 'object') return null;
  const line = String(raw.line || '').replace(/\s+/g, ' ').trim().slice(0, 400);
  if (!line || line.split(/\s+/).length > 60) return null;
  const mood = MOOD_SET.has(raw.mood) ? raw.mood : normalizeMood(fallbackMood);
  return { line, mood, emote: mood, trust_delta: 0, memory_note: '', ends_conversation: false };
}
