/**
 * Keyboard input with named actions. The game never reads raw key codes, so
 * controls can be rebound here (or later by a settings screen) without
 * touching gameplay code.
 */
export const DEFAULT_BINDINGS = {
  accelerate: ['KeyW', 'ArrowUp'],
  brake: ['KeyS', 'ArrowDown'],
  left: ['KeyA', 'ArrowLeft'],
  right: ['KeyD', 'ArrowRight'],
  handbrake: ['Space'],
  nitro: ['ShiftLeft', 'ShiftRight'],
  race: ['KeyT'],
  pause: ['KeyP', 'Escape'],
  mute: ['KeyM'],
  confirm: ['Enter'],
  interact: ['KeyE'], // Phase 7: enter/exit vehicle, use doors & shops
  radio: ['KeyN'], // Phase 15: next radio station
  reset: ['KeyR'],
  debug: ['F3'],
  npcRespond: ['KeyG'], // Phase A3: respond to a nearby main NPC
  npcTalk: ['KeyV'], // Phase A5: hold-to-talk voice input
};

const PREVENT_DEFAULT = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'Space',
  'ShiftLeft',
  'ShiftRight',
  'F3',
]);

export class InputManager {
  constructor(bindings = DEFAULT_BINDINGS) {
    this.bindings = bindings;
    this.down = new Set();
    this.pressed = new Set();
    this.released = new Set();
    this._typed = ''; // rolling letter buffer for typed cheat codes
    this.inputCapture = false; // Phase A3: true while the NPC response input is open
    this.attached = false;
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);
    this._onBlur = this._onBlur.bind(this);
  }

  attach() {
    if (this.attached) return;
    this.attached = true;
    window.addEventListener('keydown', this._onKeyDown, { passive: false });
    window.addEventListener('keyup', this._onKeyUp, { passive: false });
    window.addEventListener('blur', this._onBlur);
  }

  detach() {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this._onKeyDown);
    window.removeEventListener('keyup', this._onKeyUp);
    window.removeEventListener('blur', this._onBlur);
    this.down.clear();
    this.pressed.clear();
    this.released.clear();
  }

  /**
   * Phase A3 input-capture mode: while the one-line NPC response box is
   * open, game movement/action keys must not leak (typing "g" or "w"
   * into the box must not steer the car). Enabling capture clears any
   * held keys and the cheat buffer; keyup still clears `down` so nothing
   * sticks when capture ends.
   */
  setInputCapture(on) {
    this.inputCapture = !!on;
    if (this.inputCapture) {
      this.down.clear();
      this.pressed.clear();
      this.released.clear();
      this._typed = '';
    }
  }

  _onKeyDown(event) {
    if (this.inputCapture) {
      if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
      return;
    }
    if (event.repeat) {
      if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
      return;
    }
    if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
    if (!this.down.has(event.code)) this.pressed.add(event.code);
    this.down.add(event.code);
    // Typed cheat codes: remember recent letters (driving keys included;
    // a cheat only fires when its full sequence appears at the tail).
    if (event.key && event.key.length === 1 && /[a-z]/i.test(event.key)) {
      this._typed = (this._typed + event.key.toLowerCase()).slice(-32);
    }
  }

  /**
   * True once when the typed-letter buffer ends with the given cheat code
   * (case-insensitive). Consumes the match so it fires a single time.
   */
  matchCheat(code) {
    const needle = String(code).toLowerCase();
    if (needle && this._typed.endsWith(needle)) {
      this._typed = '';
      return true;
    }
    return false;
  }

  /**
   * True while the typed buffer ends with a substantial prefix of one of
   * the given cheat codes — i.e. the player is probably typing a cheat
   * right now. Used to suppress conflicting single-key actions (the M in
   * LEAVEMEALONE must not toggle mute halfway through the word).
   */
  typingCheat(codes) {
    return codes.some((code) => {
      const needle = String(code).toLowerCase();
      const prefixLen = Math.min(needle.length - 1, this._typed.length);
      for (let len = Math.max(4, prefixLen); len >= 4; len--) {
        if (this._typed.endsWith(needle.slice(0, len))) return true;
      }
      return false;
    });
  }

  // Highway spawn cheat: type 'highway' to spawn a random vehicle on the highway near the player
  checkHighwayCheat() {
    return this.matchCheat('highway');
  }

  _onKeyUp(event) {
    if (PREVENT_DEFAULT.has(event.code)) event.preventDefault();
    if (this.down.has(event.code)) this.released.add(event.code);
    this.down.delete(event.code);
  }

  _onBlur() {
    this.down.clear();
    this.pressed.clear();
    this.released.clear();
  }

  isDown(action) {
    const codes = this.bindings[action];
    if (!codes) return false;
    return codes.some((code) => this.down.has(code));
  }

  wasPressed(action) {
    const codes = this.bindings[action];
    if (!codes) return false;
    return codes.some((code) => this.pressed.has(code));
  }

  wasReleased(action) {
    const codes = this.bindings[action];
    if (!codes) return false;
    return codes.some((code) => this.released.has(code));
  }

  endFrame() {
    this.pressed.clear();
    this.released.clear();
  }

  get axis() {
    return {
      x: (this.isDown('right') ? 1 : 0) - (this.isDown('left') ? 1 : 0),
      y: (this.isDown('brake') ? 1 : 0) - (this.isDown('accelerate') ? 1 : 0),
    };
  }
}
