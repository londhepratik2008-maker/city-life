/**
 * AmbientAudio (Phase 11) — procedural environmental sound (no files):
 * rain (filtered noise), wind (slow-swept bandpass noise), distant
 * traffic hum (lowpassed noise, downtown-weighted), birds (scheduled
 * chirps by day), and thunder rumbles on storm flashes.
 *
 * Shares the EngineAudio mute flag via setMuted(); every method is a
 * no-op until init() is called from a user gesture.
 */
export class AmbientAudio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.volMaster = 1; // Phase 15 settings multipliers
    this.volAmbient = 1;
    this._nodes = null;
    this._birdT = 3;
    this._prevThunder = 0;
  }

  setVolumes(master, ambient) {
    this.volMaster = Math.max(0, Math.min(1, Number(master) || 0));
    this.volAmbient = Math.max(0, Math.min(1, Number(ambient) || 0));
    if (this._nodes) this._nodes.master.gain.setTargetAtTime(this.muted ? 0 : 0.85 * this.volMaster, this.ctx.currentTime, 0.05);
  }

  init() {
    if (typeof window === 'undefined') return false;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return false;
    if (!this.ctx) {
      const ctx = new AC();
      this.ctx = ctx;
      const master = ctx.createGain();
      master.gain.value = this.muted ? 0 : 0.85;
      master.connect(ctx.destination);

      const makeNoise = () => {
        const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.loop = true;
        return src;
      };

      // Rain: broadband noise -> highpass (hiss) -> gain.
      const rainSrc = makeNoise();
      const rainFilter = ctx.createBiquadFilter();
      rainFilter.type = 'highpass'; rainFilter.frequency.value = 900;
      const rainGain = ctx.createGain(); rainGain.gain.value = 0;
      rainSrc.connect(rainFilter).connect(rainGain).connect(master);
      rainSrc.start();

      // Wind: noise -> bandpass with LFO on frequency -> gain.
      const windSrc = makeNoise();
      const windFilter = ctx.createBiquadFilter();
      windFilter.type = 'bandpass'; windFilter.frequency.value = 480; windFilter.Q.value = 0.7;
      const windGain = ctx.createGain(); windGain.gain.value = 0;
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.13;
      const lfoGain = ctx.createGain(); lfoGain.gain.value = 170;
      lfo.connect(lfoGain).connect(windFilter.frequency);
      windSrc.connect(windFilter).connect(windGain).connect(master);
      windSrc.start(); lfo.start();

      // City hum: lowpassed noise, gain follows downtown-ness.
      const humSrc = makeNoise();
      const humFilter = ctx.createBiquadFilter();
      humFilter.type = 'lowpass'; humFilter.frequency.value = 240;
      const humGain = ctx.createGain(); humGain.gain.value = 0;
      humSrc.connect(humFilter).connect(humGain).connect(master);
      humSrc.start();

      this._nodes = { master, rainGain, windGain, humGain, rainFilter };
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
    return true;
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this._nodes) this._nodes.master.gain.setTargetAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime, 0.05);
  }

  _chirp() {
    if (!this._nodes || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    const base = 2200 + Math.random() * 1400;
    const hops = 2 + Math.floor(Math.random() * 3);
    let at = t;
    for (let i = 0; i < hops; i++) {
      osc.frequency.setValueAtTime(base + Math.random() * 500, at);
      osc.frequency.exponentialRampToValueAtTime(base * (1.1 + Math.random() * 0.25), at + 0.07);
      at += 0.11 + Math.random() * 0.06;
    }
    gain.gain.setValueAtTime(0, t);
    gain.gain.linearRampToValueAtTime(0.045, t + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.001, at + 0.05);
    osc.connect(gain).connect(this._nodes.master);
    osc.start(t);
    osc.stop(at + 0.1);
  }

  _thunder(strength) {
    if (!this._nodes || this.muted) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const dur = 1.2 + Math.random();
    const buf = ctx.createBuffer(1, Math.floor(ctx.sampleRate * dur), ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.03 * white) / 1.03; // brown-ish rumble
      data[i] = last * 3.2 * (1 - i / data.length);
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass'; filter.frequency.value = 180;
    const gain = ctx.createGain();
    gain.gain.value = 0.5 * strength;
    src.connect(filter).connect(gain).connect(this._nodes.master);
    src.start(t);
  }

  /**
   * @param env {weather:{rain,storm,fog}, hour, districtKey, dt}
   */
  update(dt, env = {}) {
    if (!this._nodes) return;
    const t = this.ctx.currentTime;
    const rain = env.weather?.rain || 0;
    const storm = env.weather?.storm || 0;
    const fog = env.weather?.fog || 0;
    const hour = env.hour ?? 12;
    const district = env.districtKey || '';
    const urban = district === 'downtown' || district === 'industrial' || district === 'docks' || district === 'strip' ? 1 : district === 'residential' || district === 'entertainment' ? 0.55 : 0.2;
    const n = this._nodes;
    n.rainGain.gain.setTargetAtTime(Math.min(0.22, rain * 0.22 + storm * 0.1) * this.volAmbient, t, 0.4);
    n.windGain.gain.setTargetAtTime((0.02 + rain * 0.1 + storm * 0.12 + fog * 0.02) * this.volAmbient, t, 0.6);
    n.humGain.gain.setTargetAtTime(0.05 * urban * (hour >= 6 && hour < 23 ? 1 : 0.4) * this.volAmbient, t, 0.8);
    // Birds: daytime, calm weather, greener districts.
    const birdsOk = hour >= 6 && hour < 19 && rain < 0.15 && (district === 'park' || district === 'beach' || district === 'residential');
    this._birdT -= dt || 0;
    if (birdsOk && this._birdT <= 0) {
      this._chirp();
      this._birdT = 2.5 + Math.random() * 7;
    }
    // Thunder follows the renderer's flash envelope rising edge.
    const flash = env.weather?.thunderFlash || 0;
    if (flash > 0.3 && this._prevThunder <= 0.3) this._thunder(Math.min(1, flash + storm));
    this._prevThunder = flash;
  }
}
