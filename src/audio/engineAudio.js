import { CONFIG } from '../core/config.js';

/**
 * Procedural vehicle audio via Web Audio (Phase 5) — no external files.
 *
 * Engine: two oscillators (saw + detuned sub-square) through a lowpass
 * filter; pitch scales with road speed and lifts under nitro, gain follows
 * throttle. Skid: looped noise through a bandpass, level follows drift.
 * Nitro: looped noise through a highpass, level follows boost. Collision:
 * one-shot noise thud on impact edges.
 *
 * Browser autoplay rules: the context is created/resumed only from a user
 * gesture (call `init()` from a click/keydown handler). Every method is a
 * safe no-op before init or in non-browser environments.
 */
export class EngineAudio {
  constructor() {
    this.cfg = CONFIG.audio;
    this.ctx = null;
    this.muted = false;
    this.volMaster = 1; // Phase 15 settings multipliers
    this.volEngine = 1;
    this._nodes = null;
    this._prevCollided = false;
  }

  setMasterVolume(v) {
    this.volMaster = Math.max(0, Math.min(1, Number(v) || 0));
    if (this._nodes) this._nodes.master.gain.setTargetAtTime(this.muted ? 0 : this.cfg.masterVolume * this.volMaster, this.ctx.currentTime, 0.03);
  }

  setEngineVolume(v) {
    this.volEngine = Math.max(0, Math.min(1, Number(v) || 0));
  }

  /** Oscilator pitch (Hz) for a road speed + nitro state. Pure/testable. */
  static pitchForSpeed(speedPxS, nitroActive = false) {
    const t = Math.max(0, Math.min(1, Math.abs(speedPxS) / 600));
    return 52 + t * 168 + (nitroActive ? 38 : 0);
  }

  /** Create/resume the context. Call from a user gesture. */
  init() {
    if (typeof window === 'undefined') return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!this.ctx) {
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : this.cfg.masterVolume;
      master.connect(ctx.destination);

      // Engine: saw + sub oscillator -> lowpass -> gain.
      const engineGain = ctx.createGain();
      engineGain.gain.value = 0;
      const engineFilter = ctx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.value = 420;
      engineFilter.Q.value = 1.2;
      const oscMain = ctx.createOscillator();
      oscMain.type = 'sawtooth';
      oscMain.frequency.value = 55;
      const oscSub = ctx.createOscillator();
      oscSub.type = 'square';
      oscSub.frequency.value = 27;
      const subGain = ctx.createGain();
      subGain.gain.value = 0.5;
      oscMain.connect(engineFilter);
      oscSub.connect(subGain);
      subGain.connect(engineFilter);
      engineFilter.connect(engineGain);
      engineGain.connect(master);
      oscMain.start();
      oscSub.start();

      // Shared noise buffer (skid/nitro loops + collision thuds).
      const noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 1.5, ctx.sampleRate);
      const data = noiseBuf.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;

      const skidSrc = ctx.createBufferSource();
      skidSrc.buffer = noiseBuf;
      skidSrc.loop = true;
      const skidFilter = ctx.createBiquadFilter();
      skidFilter.type = 'bandpass';
      skidFilter.frequency.value = 950;
      skidFilter.Q.value = 0.9;
      const skidGain = ctx.createGain();
      skidGain.gain.value = 0;
      skidSrc.connect(skidFilter);
      skidFilter.connect(skidGain);
      skidGain.connect(master);
      skidSrc.start();

      const nitroSrc = ctx.createBufferSource();
      nitroSrc.buffer = noiseBuf;
      nitroSrc.loop = true;
      nitroSrc.playbackRate.value = 1.7;
      const nitroFilter = ctx.createBiquadFilter();
      nitroFilter.type = 'highpass';
      nitroFilter.frequency.value = 2600;
      const nitroGain = ctx.createGain();
      nitroGain.gain.value = 0;
      nitroSrc.connect(nitroFilter);
      nitroFilter.connect(nitroGain);
      nitroGain.connect(master);
      nitroSrc.start();

      this._nodes = {
        master, oscMain, oscSub, engineFilter, engineGain,
        skidGain, nitroGain, noiseBuf,
      };
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return true;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this._nodes) {
      this._nodes.master.gain.setTargetAtTime(
        this.muted ? 0 : this.cfg.masterVolume * this.volMaster, this.ctx.currentTime, 0.03,
      );
    }
  }

  setSuspended(suspended) {
    if (!this.ctx) return;
    if (suspended && this.ctx.state === 'running') this.ctx.suspend().catch(() => {});
    else if (!suspended && this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  /** Phase 16: detonation boom — noise burst + falling sine weight. */
  boom(strength = 1) {
    if (!this.ctx || !this._nodes) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 0.9;
    const src = ctx.createBufferSource();
    src.buffer = this._nodes.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.exponentialRampToValueAtTime(120, t + dur);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.85 * Math.min(1, strength), t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filter).connect(gain).connect(this._nodes.master);
    src.start(t);
    src.stop(t + dur);
    const osc = ctx.createOscillator();
    const ogain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(130, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + dur * 0.8);
    ogain.gain.setValueAtTime(0.5 * Math.min(1, strength), t);
    ogain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(ogain).connect(this._nodes.master);
    osc.start(t);
    osc.stop(t + dur);
  }

  _thud() {
    if (!this.ctx || !this._nodes) return;
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this._nodes.noiseBuf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    const gain = ctx.createGain();
    const t = ctx.currentTime;
    gain.gain.setValueAtTime(0.5, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
    src.connect(filter);
    filter.connect(gain);
    gain.connect(this._nodes.master);
    src.start();
    src.stop(t + 0.2);
  }

  /**
   * Per-frame update. state: {speed, throttle, drifting, driftIntensity,
   * nitroActive, collided}. No-op until init() has run.
   */
  update(state) {
    if (!this.ctx || !this._nodes) return;
    const { speed = 0, throttle = false, drifting = false, driftIntensity = 0, nitroActive = false, collided = false } = state || {};
    const t = this.ctx.currentTime;
    const n = this._nodes;
    const absSpeed = Math.abs(speed);
    const pitch = EngineAudio.pitchForSpeed(absSpeed, nitroActive);
    n.oscMain.frequency.setTargetAtTime(pitch, t, 0.06);
    n.oscSub.frequency.setTargetAtTime(pitch * 0.5, t, 0.06);
    n.engineFilter.frequency.setTargetAtTime(320 + Math.min(1, absSpeed / 600) * 900, t, 0.08);
    const engineLevel = (throttle ? this.cfg.engineGain : this.cfg.idleGain) * this.volEngine;
    n.engineGain.gain.setTargetAtTime(engineLevel, t, 0.09);
    n.skidGain.gain.setTargetAtTime(
      drifting ? Math.min(this.cfg.skidGain, 0.05 + driftIntensity * this.cfg.skidGain) : 0, t, 0.05,
    );
    n.nitroGain.gain.setTargetAtTime(nitroActive ? this.cfg.nitroGain : 0, t, 0.05);
    if (collided && !this._prevCollided) this._thud();
    this._prevCollided = !!collided;
  }
}
