/**
 * TutorialManager (Phase 15) — first-run onboarding steps driven by
 * live game context (speed, mode, mission, panel/save/collect flags).
 * Completion persists via settings.tutorialDone (Game-owned); skip()
 * finishes immediately. Pure logic — Game supplies ctx each frame.
 */

export const TUTORIAL_STEPS = Object.freeze([
  { id: 'drive', text: 'Hold W to drive. Steer with A / D.', test: (c) => c.speed > 60 },
  { id: 'mission', text: 'Follow the marker to your first objective.', test: (c) => c.missionActive },
  { id: 'exit', text: 'Slow down and press E to get out of the car.', test: (c) => c.onFoot },
  { id: 'walk', text: 'Walk with WASD — hold SHIFT to run.', test: (c) => c.onFootMoved },
  { id: 'interact', text: 'Walk to a door and press E to interact.', test: (c) => c.panelOpened },
  { id: 'save', text: 'Save at a safehouse (green marker) to keep progress.', test: (c) => c.saved },
]);

export class TutorialManager {
  constructor({ onStep = null, onDone = null } = {}) {
    this.onStep = onStep;
    this.onDone = onDone;
    this.index = -1;
    this.active = false;
    this.done = false;
  }

  start() {
    if (this.done) return false;
    this.index = 0;
    this.active = true;
    this._emit();
    return true;
  }

  get current() {
    return this.active ? TUTORIAL_STEPS[this.index] || null : null;
  }

  _emit() {
    if (this.onStep) this.onStep(this.current ? this.current.text : null);
  }

  _finish() {
    this.active = false;
    this.done = true;
    if (this.onStep) this.onStep(null);
    if (this.onDone) this.onDone();
  }

  skip() {
    if (this.active) this._finish();
  }

  update(ctx) {
    if (!this.active) return;
    let guard = 0;
    while (this.active && guard++ < TUTORIAL_STEPS.length) {
      const step = this.current;
      if (!step) { this._finish(); break; }
      let ok = false;
      try { ok = !!step.test(ctx); } catch { ok = false; }
      if (!ok) break;
      this.index++;
      if (!this.current) { this._finish(); break; }
      this._emit();
    }
  }

  serialize() { return { done: this.done, index: this.index }; }
  load(data) {
    if (data && typeof data === 'object') {
      this.done = !!data.done;
      this.index = Number.isFinite(data.index) ? Math.max(0, Math.floor(data.index)) : -1;
      this.active = false;
    }
  }
}
