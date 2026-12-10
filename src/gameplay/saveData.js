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
  return { version: SAVE_VERSION, bestLapMs: null, muted: false };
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
