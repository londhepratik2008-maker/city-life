/**
 * NpcPanel (Phase A3) — the frosted-glass conversation panel, bottom-right
 * above the speedometer. Only the CURRENT exchange is ever shown (no chat
 * log): NPC name/role, mood dot, one reaction or reply line, the
 * [G] Respond hint, and a single-line input with a mic button.
 *
 * DOM elements live in index.html (#npc-panel…); when they are missing
 * (older standalone snapshots) the panel builds its own subtree inside
 * #game-root so the feature degrades gracefully instead of throwing.
 * All timers are injectable for headless tests.
 */

export const NPC_PANEL_FADE_MS = 8000;

const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);

export class NpcPanel {
  constructor(hooks = {}) {
    this.hooks = hooks; // { onSubmit(text), onCancel(), onFadeTimeout(), onInputCaptureChange(bool), onMicStart(), onMicEnd(), reduceMotion() }
    this._setTimeout = hooks.setTimeoutFn || ((fn, ms) => setTimeout(fn, ms));
    this._clearTimeout = hooks.clearTimeoutFn || ((id) => clearTimeout(id));
    this._fadeTimer = null;
    this._inputOpen = false;
    this._micDown = false;

    this.root = el('npc-panel');
    if (!this.root) this._buildDom();
    this.nameEl = el('npc-panel-name');
    this.roleEl = el('npc-panel-role');
    this.avatarEl = el('npc-panel-avatar');
    this.moodEl = el('npc-panel-mood');
    this.statusEl = el('npc-panel-status');
    this.lineEl = el('npc-panel-line');
    this.hintEl = el('npc-panel-hint');
    this.keyHintEl = el('npc-panel-key');
    this.inputRowEl = el('npc-panel-input-row');
    this.inputEl = el('npc-panel-input');
    this.micBtn = el('npc-panel-mic');
    this.thinkingEl = el('npc-panel-thinking');
    this._wireInput();
  }

  _buildDom() {
    if (typeof document === 'undefined') return;
    const host = el('game-root') || document.body;
    if (!host) return;
    const mk = (tag, id, cls, text) => {
      const n = document.createElement(tag);
      if (id) n.id = id;
      if (cls) n.className = cls;
      if (text) n.textContent = text;
      return n;
    };
    const root = mk('div', 'npc-panel', 'npc-panel');
    root.hidden = true;
    const head = mk('div', null, 'npc-panel-head');
    head.appendChild(mk('span', 'npc-panel-avatar', 'npc-panel-avatar', '?'));
    const idBox = mk('span', null, 'npc-panel-id');
    idBox.appendChild(mk('span', 'npc-panel-name', 'npc-panel-name'));
    idBox.appendChild(mk('span', 'npc-panel-role', 'npc-panel-role'));
    head.appendChild(idBox);
    head.appendChild(mk('span', 'npc-panel-mood', 'npc-panel-mood'));
    head.appendChild(mk('span', 'npc-panel-status', 'npc-panel-status'));
    root.appendChild(head);
    root.appendChild(mk('div', 'npc-panel-line', 'npc-panel-line'));
    const hint = mk('div', 'npc-panel-hint', 'npc-panel-hint');
    hint.appendChild(mk('span', 'npc-panel-key', 'key mini'));
    hint.appendChild(document.createTextNode(' Respond'));
    root.appendChild(hint);
    const row = mk('div', 'npc-panel-input-row', 'npc-panel-input-row');
    const input = mk('input', 'npc-panel-input');
    input.type = 'text';
    input.maxLength = 120;
    input.placeholder = 'Say something… (Enter to send)';
    row.appendChild(input);
    row.appendChild(mk('button', 'npc-panel-mic', 'npc-panel-mic', 'MIC'));
    root.appendChild(row);
    row.hidden = true;
    root.appendChild(mk('div', 'npc-panel-thinking', 'npc-panel-thinking', '···'));
    host.appendChild(root);
    this.root = root;
  }

  get isOpen() { return !!this.root && !this.root.hidden; }
  get isInputOpen() { return this._inputOpen; }

  _wireInput() {
    if (this.inputEl) {
      this.inputEl.addEventListener('keydown', (e) => {
        // Enter/Esc are consumed here; other keys keep bubbling so the
        // hold-[V] window listener (voice) can still see them. Game keys
        // stay blocked by InputManager capture mode regardless.
        if (e.key === 'Enter' || e.key === 'Escape') e.stopPropagation();
        if (e.key === 'Enter') {
          const text = this.inputEl.value.trim();
          if (text) this.hooks.onSubmit?.(text);
        } else if (e.key === 'Escape') {
          this.hooks.onCancel?.();
          this.closeInput();
          this._showHint();
        }
      });
    }
    if (this.micBtn) {
      const start = (e) => { e.preventDefault?.(); this._micDown = true; this.hooks.onMicStart?.(); };
      const end = () => { if (this._micDown) { this._micDown = false; this.hooks.onMicEnd?.(); } };
      this.micBtn.addEventListener('pointerdown', start);
      this.micBtn.addEventListener('pointerup', end);
      this.micBtn.addEventListener('pointerleave', end);
      this.micBtn.addEventListener('pointercancel', end);
    }
  }

  /** Set the key-hint label (from the player's remapped npcRespond binding). */
  setKeyHint(label) {
    if (this.keyHintEl) this.keyHintEl.textContent = label || 'G';
  }

  _showHint() {
    if (this.hintEl) this.hintEl.hidden = false;
    if (this.thinkingEl) this.thinkingEl.hidden = true;
  }

  _restartFade() {
    this._clearFade();
    if (this._inputOpen) return;
    this._fadeTimer = this._setTimeout(() => {
      this._fadeTimer = null;
      this.hooks.onFadeTimeout?.();
    }, NPC_PANEL_FADE_MS);
  }

  _clearFade() {
    if (this._fadeTimer !== null && this._fadeTimer !== undefined) {
      this._clearTimeout(this._fadeTimer);
      this._fadeTimer = null;
    }
  }

  /**
   * Show the current NPC line. reply: {line, mood, emote, source}.
   * statusText: tiny demo-mode line (AI LIVE / MOCK / FALLBACK).
   */
  show({ profile, reply, statusText = '' }) {
    if (!this.root || !profile || !reply) return;
    if (this.hooks.reduceMotion?.()) this.root.classList.add('no-anim');
    this.root.hidden = false;
    // force reflow-friendly class toggle for the fade/slide animation
    this.root.classList.remove('visible');
    if (this.nameEl) this.nameEl.textContent = profile.name;
    if (this.roleEl) this.roleEl.textContent = profile.role;
    if (this.avatarEl) this.avatarEl.textContent = (profile.name || '?').slice(0, 1);
    if (this.moodEl) {
      const mood = reply.mood || 'neutral';
      this.moodEl.className = `npc-panel-mood mood-${mood}`;
      this.moodEl.textContent = mood;
      this.moodEl.title = `Mood: ${mood}`;
    }
    if (this.statusEl) this.statusEl.textContent = statusText;
    if (this.lineEl) this.lineEl.textContent = reply.line;
    if (this.root.style) { /* tint hook for Phase A4 mood tint */ }
    this.root.dataset.mood = reply.mood || 'neutral';
    this._showHint();
    this.root.classList.add('visible');
    this._restartFade();
  }

  /** Thinking indicator while Gemini/the server is answering. Opens the
   *  panel if needed (reaction trigger fires before any line exists). */
  showThinking() {
    if (!this.root) return;
    this.root.hidden = false;
    this.root.classList.add('visible');
    if (this.thinkingEl) this.thinkingEl.hidden = false;
    if (this.hintEl) this.hintEl.hidden = true;
    this._clearFade();
  }

  /** Open the one-line input and capture game keys (movement must not leak). */
  openInput() {
    if (!this.inputEl || !this.isOpen) return;
    this._inputOpen = true;
    this._clearFade();
    if (this.hintEl) this.hintEl.hidden = true;
    if (this.thinkingEl) this.thinkingEl.hidden = true;
    if (this.inputRowEl) this.inputRowEl.hidden = false;
    this.hooks.onInputCaptureChange?.(true);
    if (typeof this.inputEl.focus === 'function') this.inputEl.focus();
  }

  closeInput() {
    this._inputOpen = false;
    if (this.inputRowEl) this.inputRowEl.hidden = true;
    if (this.inputEl) this.inputEl.value = '';
    this.hooks.onInputCaptureChange?.(false);
    this._restartFade();
  }

  /** Briefly show a local goodbye line, then hide (walk-away path). */
  showGoodbye(line) {
    if (this.lineEl && line) this.lineEl.textContent = line;
  }

  close() {
    this._clearFade();
    const wasCapturing = this._inputOpen;
    this._inputOpen = false;
    if (this.inputRowEl) this.inputRowEl.hidden = true;
    if (this.inputEl) this.inputEl.value = '';
    if (wasCapturing) this.hooks.onInputCaptureChange?.(false);
    if (this._micDown) { this._micDown = false; this.hooks.onMicEnd?.(); }
    if (this.root) {
      this.root.classList.remove('visible');
      this.root.hidden = true;
    }
  }
}
