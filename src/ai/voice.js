/**
 * voice — NPC voice input/output (Phase A5).
 *
 * Input: browser Speech Recognition (hold [V] or hold the panel MIC
 * button). Interim results fill the one-line response box live; on
 * release the final transcript is handed to Game, which either sends it
 * immediately (auto-send setting) or leaves it in the box for editing.
 * Output: Speech Synthesis reading the NPC's line with that NPC's
 * pitch/rate/voice hint from npcProfiles (each of the five sounds
 * distinct even on the same system voice).
 *
 * Everything browser-specific is injected (windowObj) so the whole
 * state machine is testable headlessly with fakes. Unsupported browsers
 * degrade cleanly: inputSupported=false hides/disables the mic path,
 * speak() simply returns false. Mute (the game's master mute setting)
 * and the TTS toggle both silence output; cancel() stops speech when
 * the panel closes.
 */

const FEMALE_HINTS = ['zira', 'samantha', 'jenny', 'aria', 'ana', 'katja'];
const MALE_HINTS = ['david', 'guy', 'christopher', 'eric', 'brian', 'roger'];

export class NpcVoiceManager {
  /**
   * @param {object} [opts]
   *   windowObj (defaults to global window/globalThis),
   *   settingsProvider() -> {voiceInput, tts, volume, muted, autoSend},
   *   onInterim(text), onFinalTranscript(text), onError(code)
   */
  constructor(opts = {}) {
    this._window = opts.windowObj
      || (typeof window !== 'undefined' ? window : globalThis);
    this.settingsProvider = opts.settingsProvider || (() => ({}));
    this.onInterim = opts.onInterim || null;
    this.onFinalTranscript = opts.onFinalTranscript || null;
    this.onError = opts.onError || null;
    this._recognition = null;
    this._listening = false;
    this._finalText = '';
    this._interimText = '';
  }

  _settings() {
    const s = this.settingsProvider() || {};
    return {
      voiceInput: s.voiceInput !== false,
      tts: s.tts !== false,
      volume: Number.isFinite(s.volume) ? Math.max(0, Math.min(1, s.volume)) : 1,
      muted: !!s.muted,
      autoSend: s.autoSend !== false,
    };
  }

  get recognitionCtor() {
    return this._window?.SpeechRecognition || this._window?.webkitSpeechRecognition || null;
  }

  get inputSupported() { return !!this.recognitionCtor; }

  get synthesisSupported() {
    return !!(this._window?.speechSynthesis && typeof this._window?.SpeechSynthesisUtterance === 'function');
  }

  get isListening() { return this._listening; }

  /* -------------------------------------------------------------- output */

  _pickVoice(voiceHint) {
    const synth = this._window?.speechSynthesis;
    if (!synth || typeof synth.getVoices !== 'function') return null;
    let voices = [];
    try { voices = synth.getVoices() || []; } catch { return null; }
    if (!voices.length) return null;
    const hint = String(voiceHint || '').toLowerCase();
    const hints = hint.includes('female') ? FEMALE_HINTS : hint.includes('male') ? MALE_HINTS : [];
    const byHint = voices.find((v) => hints.some((h) => String(v.name || '').toLowerCase().includes(h)));
    if (byHint) return byHint;
    return voices.find((v) => String(v.lang || '').toLowerCase().startsWith('en')) || voices[0];
  }

  /**
   * Speak an NPC line in their voice. Returns true when speech started.
   * No-op (false) when TTS is off, the game is muted, or unsupported.
   */
  speak(text, profile) {
    const s = this._settings();
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean || !s.tts || s.muted || !this.synthesisSupported) return false;
    const synth = this._window.speechSynthesis;
    try { synth.cancel?.(); } catch { /* ignore */ }
    const utt = new this._window.SpeechSynthesisUtterance(clean);
    const voiceCfg = profile?.voice || {};
    utt.pitch = Number.isFinite(voiceCfg.pitch) ? voiceCfg.pitch : 1;
    utt.rate = Number.isFinite(voiceCfg.rate) ? voiceCfg.rate : 1;
    utt.volume = s.volume;
    const voice = this._pickVoice(voiceCfg.voiceHint);
    if (voice) utt.voice = voice;
    try {
      synth.speak(utt);
      return true;
    } catch {
      return false;
    }
  }

  /** Stop any ongoing speech (called when the panel closes). */
  cancel() {
    try { this._window?.speechSynthesis?.cancel?.(); } catch { /* ignore */ }
    return true;
  }

  /* --------------------------------------------------------------- input */

  /**
   * Begin hold-to-talk recognition. Returns true when listening started.
   * Interim transcripts stream to onInterim; the final transcript is
   * delivered to onFinalTranscript when recognition ends (release).
   */
  startListening() {
    if (this._listening) return true;
    const s = this._settings();
    if (!s.voiceInput) return false;
    const Ctor = this.recognitionCtor;
    if (!Ctor) {
      this.onError?.('not-supported');
      return false;
    }
    let rec;
    try { rec = new Ctor(); } catch {
      this.onError?.('not-supported');
      return false;
    }
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-US';
    this._finalText = '';
    this._interimText = '';
    rec.onresult = (event) => {
      const results = event?.results || [];
      const start = Number.isFinite(event?.resultIndex) ? event.resultIndex : 0;
      let interim = '';
      for (let i = start; i < results.length; i++) {
        const alt = results[i]?.[0];
        const transcript = alt?.transcript || '';
        if (results[i]?.isFinal) this._finalText += transcript;
        else interim += transcript;
      }
      this._interimText = interim;
      const combined = (this._finalText + interim).trim();
      if (combined) this.onInterim?.(combined);
    };
    rec.onerror = (event) => {
      this.onError?.(event?.error || 'recognition-error');
    };
    rec.onend = () => {
      this._listening = false;
      this._recognition = null;
      const finalText = this._finalText.trim() || this._interimText.trim();
      this._finalText = '';
      this._interimText = '';
      if (finalText) this.onFinalTranscript?.(finalText);
    };
    this._recognition = rec;
    try {
      rec.start();
      this._listening = true;
      return true;
    } catch {
      this._recognition = null;
      this._listening = false;
      return false;
    }
  }

  /** Release hold-to-talk: stops recognition; onend delivers the transcript. */
  stopListening() {
    if (!this._listening || !this._recognition) return false;
    try { this._recognition.stop(); } catch { /* onend may still fire */ }
    return true;
  }
}
