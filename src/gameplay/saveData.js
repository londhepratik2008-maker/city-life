/**
 * Versioned localStorage save data (Phase 5).
 *
 * Single key holding one JSON document:
 *   { version: 1, bestLapMs: number|null, muted: boolean }
 * `storeSave(partial)` merges into the current document so systems that
 * own one field (race best lap, audio mute) never clobber each other's.
 * Bump SAVE_VERSION (and migrate in loadSave) when the shape changes.
 * Safe to call in headless/non-browser contexts (no-ops with defaults).
 */
const SAVE_KEY = 'citylife-save-v1';
const SAVE_VERSION = 1;

function defaults() {
  return {
    version: SAVE_VERSION, bestLapMs: null, muted: false,
    cash: null, playerPos: null, engineLevel: 0, tireLevel: 0, customColor: null, fuel: null, storage: [], missions: null,
    economy: null, progression: null, collectibles: null, worldEvents: null,
    npcAi: null, // Phase A2: validated deeply by saveSystem on migration to v3 slots
  };
}

export function loadSave() {
  try {
    if (typeof localStorage === 'undefined') return defaults();
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return defaults();
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return defaults();
    // Future migrations hook in here on parsed.version.
    return {
      version: SAVE_VERSION,
      bestLapMs: Number.isFinite(parsed.bestLapMs) && parsed.bestLapMs > 0 ? parsed.bestLapMs : null,
      muted: !!parsed.muted,
      // Phase 8 safehouse save fields (validated, optional).
      cash: Number.isFinite(parsed.cash) && parsed.cash >= 0 ? Math.floor(parsed.cash) : null,
      playerPos: parsed.playerPos && Number.isFinite(parsed.playerPos.x) && Number.isFinite(parsed.playerPos.y)
        ? { x: parsed.playerPos.x, y: parsed.playerPos.y, angle: Number.isFinite(parsed.playerPos.angle) ? parsed.playerPos.angle : 0 }
        : null,
      engineLevel: Number.isFinite(parsed.engineLevel) ? Math.max(0, Math.min(3, Math.floor(parsed.engineLevel))) : 0,
      tireLevel: Number.isFinite(parsed.tireLevel) ? Math.max(0, Math.min(3, Math.floor(parsed.tireLevel))) : 0,
      customColor: typeof parsed.customColor === 'string' ? parsed.customColor : null,
      fuel: Number.isFinite(parsed.fuel) ? Math.max(0, Math.min(100, parsed.fuel)) : null,
      storage: Array.isArray(parsed.storage) ? parsed.storage.filter((r) => r && r.typeId) : [],
      // Phase 9 mission-system progression (story chapter + stats).
      missions: parsed.missions && typeof parsed.missions === 'object' ? parsed.missions : null,
      // Phase 11/12: economy ledger totals, progression, collectibles.
      economy: parsed.economy && typeof parsed.economy === 'object' ? parsed.economy : null,
      progression: parsed.progression && typeof parsed.progression === 'object' ? parsed.progression : null,
      collectibles: parsed.collectibles && typeof parsed.collectibles === 'object' ? parsed.collectibles : null,
      worldEvents: parsed.worldEvents && typeof parsed.worldEvents === 'object' ? parsed.worldEvents : null,
      npcAi: parsed.npcAi && typeof parsed.npcAi === 'object' ? parsed.npcAi : null,
    };
  } catch {
    return defaults();
  }
}

export function storeSave(partial = {}) {
  const data = { ...loadSave(), ...partial, version: SAVE_VERSION };
  try {
    if (typeof localStorage === 'undefined') return data;
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    /* storage unavailable (private mode etc.) — session-only fallback */
  }
  return data;
}
