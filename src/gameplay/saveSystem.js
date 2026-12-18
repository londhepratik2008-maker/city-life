/**
 * SaveSystem (Phase 14) — versioned multi-slot persistence.
 *
 * Storage layout (localStorage):
 *   citylife-save-slot-<n>      primary slot envelope (v3; AI NPC memory in data.npcAi)
 *   citylife-save-slot-<n>.bak  previous good envelope (rotation backup)
 *   citylife-save-v1            legacy Phase 5-13 single save (migrated)
 *   citylife-settings           player settings (volumes, keys, toggles)
 *
 * Envelope: { version, savedAt, checksum, data } where data is the flat
 * field bag Game has always used (cash, storage, missions, ...).
 * Integrity: FNV-1a checksum over the JSON payload. Load order:
 * slot -> slot backup -> legacy migration -> fresh defaults. Saving
 * writes the previous envelope to .bak BEFORE replacing, so a failed
 * or corrupted write can never destroy the last good save. Full
 * snapshots are also archived to IndexedDB when available
 * (saveDatabase.js) — localStorage stays the fast boot source.
 */
import { sanitizeNpcAiData } from '../ai/npcMemory.js';

export const SAVE_VERSION = 3; // v3: + data.npcAi (AI NPC memory, Phase A2; v1/v2 migrate)
export const SAVE_SLOTS = [1, 2, 3];
const LEGACY_KEY = 'citylife-save-v1';
const SETTINGS_KEY = 'citylife-settings';

export const DEFAULT_SETTINGS = Object.freeze({
  muted: false,
  masterVolume: 1, // 0..1 multiplier on engine/ambient masters
  engineVolume: 1,
  ambientVolume: 1,
  musicVolume: 0.7,
  radioStation: 0, // index into RadioManager stations (0 = first music station)
  shake: true,
  reduceFlash: false,
  quality: 'auto', // 'auto' | 'high' | 'low'
  npcVoiceInput: true, // Phase A5: hold-[V] / MIC speech recognition
  npcTts: true, // Phase A5: spoken NPC lines
  npcVoiceVolume: 1, // 0..1
  npcVoiceAutoSend: true, // send the transcript on mic release (vs. leave it editable)
  activeSlot: 1,
  keys: null, // {action: [codes]} overrides, null = defaults
  tutorialDone: false,
});

function fnv1a(str) {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function memoryStorage() {
  const m = new Map();
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
  };
}

function resolveStorage(injected) {
  if (injected) return injected;
  try {
    if (typeof localStorage !== 'undefined') {
      const probe = '__citylife_probe__';
      localStorage.setItem(probe, '1');
      localStorage.removeItem(probe);
      return localStorage;
    }
  } catch { /* private mode / quota: fall back to memory */ }
  return memoryStorage();
}

/** Validate + repair a flat save-data bag. Never throws. */
export function validateSaveData(data) {
  const issues = [];
  const out = { ...(data && typeof data === 'object' ? data : {}) };
  if (!Number.isFinite(out.cash) || out.cash < 0) { if (out.cash !== undefined) issues.push('cash reset'); out.cash = 0; }
  if (out.playerPos != null && (!Number.isFinite(out.playerPos.x) || !Number.isFinite(out.playerPos.y))) {
    issues.push('playerPos dropped'); out.playerPos = null;
  }
  if (out.storage != null && !Array.isArray(out.storage)) { issues.push('storage dropped'); out.storage = []; }
  if (Array.isArray(out.storage)) {
    out.storage = out.storage.filter((r) => r && typeof r.typeId === 'string');
  }
  if (out.missions && typeof out.missions === 'object') {
    const ch = out.missions.storyChapter;
    if (!Number.isFinite(ch) || ch < 0 || ch > 6) { issues.push('storyChapter clamped'); out.missions = { ...out.missions, storyChapter: Math.max(0, Math.min(6, Math.floor(Number(ch) || 0))) }; }
  }
  if (out.fuel != null && (!Number.isFinite(out.fuel) || out.fuel < 0 || out.fuel > 100)) {
    issues.push('fuel clamped'); out.fuel = Math.max(0, Math.min(100, Number(out.fuel) || 0));
  }
  if (out.bestLapMs != null && !(Number.isFinite(out.bestLapMs) && out.bestLapMs > 0)) {
    issues.push('bestLapMs dropped'); out.bestLapMs = null;
  }
  // Phase A2: AI NPC memory (always present in v3; older saves migrate
  // to an empty memory blob here, so loading an old save never breaks).
  const cleanNpcAi = sanitizeNpcAiData(out.npcAi);
  if (out.npcAi !== undefined && JSON.stringify(out.npcAi) !== JSON.stringify(cleanNpcAi)) {
    issues.push('npcAi repaired');
  }
  out.npcAi = cleanNpcAi;
  return { data: out, issues };
}

export function validateSettings(raw) {
  const out = { ...DEFAULT_SETTINGS };
  if (!raw || typeof raw !== 'object') return out;
  const num01 = (v, dflt) => (Number.isFinite(v) ? Math.max(0, Math.min(1, v)) : dflt);
  out.muted = !!raw.muted;
  out.masterVolume = num01(raw.masterVolume, 1);
  out.engineVolume = num01(raw.engineVolume, 1);
  out.ambientVolume = num01(raw.ambientVolume, 1);
  out.musicVolume = num01(raw.musicVolume, 0.7);
  out.radioStation = Number.isFinite(raw.radioStation) ? Math.max(0, Math.floor(raw.radioStation)) : 0;
  out.shake = raw.shake !== false;
  out.reduceFlash = !!raw.reduceFlash;
  out.quality = ['auto', 'high', 'low'].includes(raw.quality) ? raw.quality : 'auto';
  out.npcVoiceInput = raw.npcVoiceInput !== false;
  out.npcTts = raw.npcTts !== false;
  out.npcVoiceVolume = num01(raw.npcVoiceVolume, 1);
  out.npcVoiceAutoSend = raw.npcVoiceAutoSend !== false;
  out.activeSlot = SAVE_SLOTS.includes(raw.activeSlot) ? raw.activeSlot : 1;
  out.keys = raw.keys && typeof raw.keys === 'object' ? raw.keys : null;
  out.tutorialDone = !!raw.tutorialDone;
  return out;
}

export class SaveManager {
  constructor(storage) {
    this.storage = resolveStorage(storage);
    this.settings = this.loadSettings();
  }

  slotKey(n) { return `citylife-save-slot-${n}`; }
  backupKey(n) { return `citylife-save-slot-${n}.bak`; }

  _readEnvelope(key) {
    let raw = null;
    try { raw = this.storage.getItem(key); } catch { return null; }
    if (!raw) return null;
    let env = null;
    try { env = JSON.parse(raw); } catch { return { corrupt: true }; }
    if (!env || typeof env !== 'object' || !env.data) return { corrupt: true };
    const expect = fnv1a(JSON.stringify(env.data));
    if (env.checksum && env.checksum !== expect) return { corrupt: true };
    return env;
  }

  /** Migrate a legacy v1 flat save into a v2 envelope (in memory). */
  _migrateLegacy(flat) {
    const { data } = validateSaveData(flat);
    return { version: SAVE_VERSION, savedAt: Date.now(), migratedFrom: 1, data };
  }

  _envelopeToData(env) {
    if (!env || env.corrupt) return null;
    const v = env.version || 1;
    const flat = v >= SAVE_VERSION ? env.data : this._migrateLegacy(env.data || {}).data;
    return validateSaveData(flat).data;
  }

  /**
   * Load slot n. Resolution: slot -> backup -> legacy (slot 1) -> null.
   * Returns { data, source: 'slot'|'backup'|'legacy'|null, savedAt }.
   */
  loadSlot(n) {
    const env = this._readEnvelope(this.slotKey(n));
    if (env && !env.corrupt) return { data: this._envelopeToData(env), source: 'slot', savedAt: env.savedAt || null };
    const bak = this._readEnvelope(this.backupKey(n));
    if (bak && !bak.corrupt) return { data: this._envelopeToData(bak), source: 'backup', savedAt: bak.savedAt || null };
    if (n === 1) {
      let legacy = null;
      try { legacy = JSON.parse(this.storage.getItem(LEGACY_KEY) || 'null'); } catch { legacy = null; }
      if (legacy && typeof legacy === 'object') {
        const data = validateSaveData(legacy).data;
        // Persist the migration so the next boot reads the slot directly.
        this.saveSlot(1, data, { migrated: true });
        return { data, source: 'legacy', savedAt: null };
      }
    }
    return { data: null, source: null, savedAt: null };
  }

  loadActive() {
    return this.loadSlot(this.settings.activeSlot);
  }

  /**
   * Save slot n atomically-ish: previous good envelope rotates to .bak
   * first; failures leave the backup (and usually the old slot) intact.
   * Returns { ok, error? }.
   */
  saveSlot(n, flatData, opts = {}) {
    if (!SAVE_SLOTS.includes(n)) return { ok: false, error: 'bad slot' };
    const { data } = validateSaveData(flatData);
    const env = {
      version: SAVE_VERSION,
      savedAt: Date.now(),
      ...(opts.migrated ? { migratedFrom: 1 } : {}),
      checksum: fnv1a(JSON.stringify(data)),
      data,
    };
    try {
      const prev = this.storage.getItem(this.slotKey(n));
      if (prev) {
        // Only rotate a parseable previous envelope into the backup.
        try { JSON.parse(prev); this.storage.setItem(this.backupKey(n), prev); } catch { /* keep older backup */ }
      }
      this.storage.setItem(this.slotKey(n), JSON.stringify(env));
    } catch (e) {
      return { ok: false, error: String(e?.message || e) };
    }
    // Archive a full snapshot to IndexedDB when available (non-blocking).
    if (typeof indexedDB !== 'undefined') {
      import('./saveDatabase.js')
        .then((m) => m.saveSnapshot(n, data))
        .catch(() => {});
    }
    return { ok: true };
  }

  saveActive(data) {
    return this.saveSlot(this.settings.activeSlot, data);
  }

  /** Lightweight metadata for menus/panels (never throws). */
  slotInfo(n) {
    const { data, source, savedAt } = this.loadSlot(n);
    if (!data) return { exists: false, slot: n };
    return {
      exists: true,
      slot: n,
      source,
      savedAt,
      cash: Number.isFinite(data.cash) ? data.cash : 0,
      storyChapter: data.missions?.storyChapter ?? 0,
      vehicles: Array.isArray(data.storage) ? data.storage.length : 0,
    };
  }

  loadSettings() {
    let raw = null;
    try { raw = JSON.parse(this.storage.getItem(SETTINGS_KEY) || 'null'); } catch { raw = null; }
    this.settings = validateSettings(raw);
    return this.settings;
  }

  saveSettings(settings) {
    this.settings = validateSettings({ ...this.settings, ...settings });
    try { this.storage.setItem(SETTINGS_KEY, JSON.stringify(this.settings)); } catch { /* memory-only */ }
    return this.settings;
  }
}
