/**
 * RadioManager (Phase 15) — procedural WebAudio music stations. No
 * audio files: a tiny step sequencer schedules triangle/sine notes.
 * Stations: Pulse FM (driving arp), Sunset AM (slow pads), Off.
 * The station index persists in settings; playback starts only after
 * a user gesture (init() from beginPlay), like the other audio buses.
 */

export const RADIO_STATIONS = Object.freeze([
  {
    name: 'Pulse FM', bpm: 112, base: 220, wave: 'triangle', bassWave: 'sine',
    melody: [0, 4, 7, 12, 7, 4, 9, 12, 0, 4, 7, 12, 16, 12, 7, 4],
  },
  {
    name: 'Sunset AM', bpm: 72, base: 196, mode: 'pad',
    melody: [0, 7, 4, 11, 0, 7, 4, 11],
  },
  { name: 'Off' },
]);

const semi = (root, n) => root * Math.pow(2, n / 12);

export class RadioManager {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volume = 0.7; // musicVolume setting (0..1)
    this.stationIndex = 0;
    this._nodes = null;
    this._step = 0;
    this._nextAt = 0;
  }

  get station() { return RADIO_STATIONS[this.stationIndex] || RADIO_STATIONS[0]; }
  get isOff() { return this.station.name === 'Off'; }
  stationLabel() { return this.isOff ? 'Radio Off' : this.station.name; }

  /** Cycle to the next station (persisted by Game via settings). */
  nextStation() {
    this.stationIndex = (this.stationIndex + 1) % RADIO_STATIONS.length;
    this._step = 0;
    if (this.ctx) this._nextAt = this.ctx.currentTime + 0.06;
    return this.stationLabel();
  }

  setStationIndex(i) {
    const n = RADIO_STATIONS.length;
    this.stationIndex = ((Math.floor(i) % n) + n) % n;
  }

  setVolume(v) { this.volume = Math.max(0, Math.min(1, Number(v) || 0)); }
  setMuted(m) { this.muted = !!m; }

  init() {
    if (typeof window === 'undefined') return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!this.ctx) {
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = 0.5;
      master.connect(ctx.destination);
      this._nodes = { master };
      this._nextAt = ctx.currentTime + 0.1;
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return true;
  }

  _note(freq, at, dur, gainVal, wave) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = wave;
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(gainVal, at + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.001, at + dur);
    osc.connect(gain).connect(this._nodes.master);
    osc.start(at);
    osc.stop(at + dur + 0.05);
  }

  update(dt = 0) {
    if (!this.ctx || !this._nodes || this.isOff || this.muted || this.volume <= 0) return;
    const st = this.station;
    const stepDur = 60 / (st.bpm || 100) / 2; // eighth notes
    const now = this.ctx.currentTime;
    if (this._nextAt < now) this._nextAt = now + 0.06;
    // Schedule ahead up to ~0.25s.
    while (this._nextAt < now + 0.25) {
      const at = this._nextAt;
      const len = st.melody.length;
      const semiDeg = st.melody[this._step % len];
      if (st.mode === 'pad') {
        // Root + fifth pad chord tones, long release.
        this._note(semi(st.base, semiDeg), at, stepDur * 3.2, 0.055 * this.volume, 'sine');
        this._note(semi(st.base, semiDeg + 7), at, stepDur * 3.2, 0.04 * this.volume, 'sine');
        if (this._step % 4 === 0) this._note(semi(st.base, semiDeg - 12), at, stepDur * 3.5, 0.07 * this.volume, 'sine');
      } else {
        this._note(semi(st.base * 2, semiDeg), at, stepDur * 0.9, 0.09 * this.volume, st.wave || 'triangle');
        if (this._step % 4 === 0) this._note(semi(st.base, semiDeg % 12), at, stepDur * 1.8, 0.11 * this.volume, st.bassWave || 'sine');
      }
      this._step++;
      this._nextAt += stepDur;
    }
  }
}
