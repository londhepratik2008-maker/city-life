/**
 * npcSounds — tiny procedural UI blips for the NPC panel (Phase A6,
 * asset-pack item "small subtle sounds"). Original WebAudio tones, no
 * audio files (the repo has none anywhere). The AudioContext is created
 * lazily on first use and injected in tests; the master mute + volume
 * settings gate everything.
 */
export class NpcSoundFX {
  constructor(opts = {}) {
    this._ctx = opts.audioContext || null;
    this._ctxFactory = opts.audioContextFactory || null;
    this.settingsProvider = opts.settingsProvider || (() => ({}));
  }

  _settings() {
    const s = this.settingsProvider() || {};
    return {
      muted: !!s.muted,
      volume: Number.isFinite(s.volume) ? Math.max(0, Math.min(1, s.volume)) : 1,
    };
  }

  _context() {
    if (this._ctx) return this._ctx;
    const AC = this._ctxFactory
      || (typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null);
    if (!AC) return null;
    try { this._ctx = new AC(); } catch { return null; }
    return this._ctx;
  }

  _tone(freq, durSec, { type = 'sine', gain = 0.12, delaySec = 0 } = {}) {
    const s = this._settings();
    if (s.muted || s.volume <= 0) return false;
    const ctx = this._context();
    if (!ctx) return false;
    try {
      if (ctx.state === 'suspended' && typeof ctx.resume === 'function') ctx.resume();
      const t0 = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = freq;
      g.gain.setValueAtTime(Math.max(0.0001, gain * s.volume), t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + durSec);
      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t0);
      osc.stop(t0 + durSec + 0.02);
      return true;
    } catch {
      return false;
    }
  }

  /** NPC noticed the player (instant reaction). */
  playPop() { return this._tone(660, 0.08, { type: 'triangle', gain: 0.10 }); }
  /** Player sent their line. */
  playSend() {
    return this._tone(520, 0.07, { type: 'sine', gain: 0.10 })
      && this._tone(780, 0.09, { type: 'sine', gain: 0.10, delaySec: 0.06 });
  }
  /** NPC reply arrived. */
  playReceive() {
    return this._tone(440, 0.08, { type: 'sine', gain: 0.09 })
      && this._tone(587, 0.11, { type: 'sine', gain: 0.09, delaySec: 0.07 });
  }
  playMicStart() { return this._tone(880, 0.06, { type: 'sine', gain: 0.08 }); }
  playMicStop() { return this._tone(620, 0.06, { type: 'sine', gain: 0.08 }); }
}
