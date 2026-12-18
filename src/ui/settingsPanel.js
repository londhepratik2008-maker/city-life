/**
 * SettingsPanel (Phase 15) — pause/main-menu settings surface:
 * volume sliders, accessibility toggles (shake, reduce flashing),
 * quality mode, radio station, and keyboard remapping. Pure DOM +
 * callbacks into Game; persistence lives in SaveManager settings.
 */

const KEYBIND_ACTIONS = [
  ['accelerate', 'Accelerate'], ['brake', 'Brake / Reverse'], ['left', 'Steer Left'],
  ['right', 'Steer Right'], ['handbrake', 'Handbrake'], ['nitro', 'Nitro / Run'],
  ['interact', 'Interact / Enter-Exit'], ['radio', 'Radio Next Station'],
  ['race', 'Time Trial'], ['pause', 'Pause'], ['mute', 'Mute'], ['reset', 'Reset Car'],
  ['npcRespond', 'Respond to NPC'], ['npcTalk', 'Hold to Talk (voice)'], // Phase A3/A5
];

const prettyCode = (code) => String(code || '').replace(/^Key/, '').replace(/^Digit/, '').replace('ShiftLeft', 'LShift').replace('ShiftRight', 'RShift');

export class SettingsPanel {
  constructor(hooks = {}) {
    this.hooks = hooks; // { getSettings(), onChange(patch), getBindings(), onKeybind(action,code), onRadioNext(), getRadioLabel() }
    const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    this.root = el('settings-panel');
    this.rowsEl = el('settings-rows');
    this._captureAction = null;
    this._onKey = (e) => {
      if (!this._captureAction) return;
      e.preventDefault();
      const action = this._captureAction;
      const code = e.code;
      this._captureAction = null;
      window.removeEventListener('keydown', this._onKey, true);
      this.hooks.onKeybind?.(action, code);
      this.refresh();
    };
    if (this.root) {
      el('settings-close')?.addEventListener('click', () => this.close());
      this._build();
    }
  }

  get isOpen() { return !!this.root && !this.root.hidden; }

  open() {
    if (!this.root) return;
    this.root.hidden = false;
    this.refresh();
  }

  close() {
    if (this.root) this.root.hidden = true;
    if (this._captureAction) {
      this._captureAction = null;
      window.removeEventListener('keydown', this._onKey, true);
    }
  }

  _row(label) {
    const row = document.createElement('div');
    row.className = 'settings-row';
    const lab = document.createElement('span');
    lab.className = 'settings-label';
    lab.textContent = label;
    row.appendChild(lab);
    return row;
  }

  _build() {
    const s = this.hooks.getSettings ? this.hooks.getSettings() : {};
    const slider = (label, keyName) => {
      const row = this._row(label);
      const input = document.createElement('input');
      input.type = 'range'; input.min = '0'; input.max = '100';
      input.dataset.setting = keyName;
      input.addEventListener('input', () => this.hooks.onChange?.({ [keyName]: Number(input.value) / 100 }));
      row.appendChild(input);
      this.rowsEl.appendChild(row);
      return input;
    };
    slider('Master volume', 'masterVolume');
    slider('Engine', 'engineVolume');
    slider('Ambient world', 'ambientVolume');
    slider('Music / radio', 'musicVolume');

    const toggle = (label, keyName) => {
      const row = this._row(label);
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.dataset.setting = keyName;
      input.addEventListener('change', () => this.hooks.onChange?.({ [keyName]: input.checked }));
      row.appendChild(input);
      this.rowsEl.appendChild(row);
      return input;
    };
    toggle('Screen shake', 'shake');
    toggle('Reduce flashing (accessibility)', 'reduceFlash');
    toggle('NPC voice input (hold V / MIC)', 'npcVoiceInput'); // Phase A5
    toggle('NPC speech (TTS)', 'npcTts');
    toggle('Voice auto-send on release', 'npcVoiceAutoSend');
    slider('NPC voice volume', 'npcVoiceVolume');

    const qRow = this._row('Quality');
    const sel = document.createElement('select');
    sel.dataset.setting = 'quality';
    for (const [v, label] of [['auto', 'Auto'], ['high', 'High'], ['low', 'Performance']]) {
      const opt = document.createElement('option');
      opt.value = v; opt.textContent = label;
      sel.appendChild(opt);
    }
    sel.addEventListener('change', () => this.hooks.onChange?.({ quality: sel.value }));
    qRow.appendChild(sel);
    this.rowsEl.appendChild(qRow);

    const radioRow = this._row('Radio');
    const radioLabel = document.createElement('span');
    radioLabel.dataset.setting = 'radioLabel';
    const nextBtn = document.createElement('button');
    nextBtn.className = 'shop-btn secondary';
    nextBtn.textContent = 'Next station';
    nextBtn.addEventListener('click', () => { this.hooks.onRadioNext?.(); this.refresh(); });
    radioRow.appendChild(radioLabel);
    radioRow.appendChild(nextBtn);
    this.rowsEl.appendChild(radioRow);

    const keysTitle = document.createElement('div');
    keysTitle.className = 'shop-title';
    keysTitle.style.fontSize = '13px';
    keysTitle.textContent = 'KEYBOARD — click, then press a key';
    this.rowsEl.appendChild(keysTitle);
    for (const [action, label] of KEYBIND_ACTIONS) {
      const row = this._row(label);
      const btn = document.createElement('button');
      btn.className = 'shop-btn secondary';
      btn.dataset.keybind = action;
      btn.addEventListener('click', () => {
        this._captureAction = action;
        btn.textContent = 'press a key…';
        window.addEventListener('keydown', this._onKey, true);
      });
      row.appendChild(btn);
      this.rowsEl.appendChild(row);
    }
  }

  refresh() {
    if (!this.root) return;
    const s = this.hooks.getSettings ? this.hooks.getSettings() : {};
    for (const input of this.root.querySelectorAll('[data-setting]')) {
      const k = input.dataset.setting;
      if (input.type === 'range') input.value = Math.round((s[k] ?? 1) * 100);
      else if (input.type === 'checkbox') input.checked = !!s[k];
      else if (input.tagName === 'SELECT') input.value = s[k] || 'auto';
      else if (k === 'radioLabel') input.textContent = this.hooks.getRadioLabel ? this.hooks.getRadioLabel() : '';
    }
    const bindings = this.hooks.getBindings ? this.hooks.getBindings() : {};
    for (const btn of this.root.querySelectorAll('[data-keybind]')) {
      const action = btn.dataset.keybind;
      if (this._captureAction === action) continue;
      btn.textContent = (bindings[action] || []).map(prettyCode).join(' / ') || '—';
    }
  }
}
