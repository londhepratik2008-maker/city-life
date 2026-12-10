import { SkidMarks } from './skidMarks.js';
import { SmokeParticles } from './smokeParticles.js';

/**
 * Owns the visual consequences of losing traction.
 *
 * The manager only consumes a plain telemetry snapshot (position, wheel
 * positions, slip intensity, surface) produced by the player facade; it has no
 * dependency on the vehicle physics module and can be driven by any entity.
 */
export class EffectsManager {
  constructor(world) {
    this.world = world;
    this.skidMarks = new SkidMarks();
    this.smoke = new SmokeParticles();
  }

  reset() {
    this.skidMarks.reset();
    this.smoke.reset();
  }

  update(dt, telemetry) {
    if (!telemetry) {
      this.skidMarks.breakTrail();
      this.smoke.resetBudget();
      return;
    }

    const speed = telemetry.totalSpeed;
    const sliding =
      speed > 25 &&
      (telemetry.drifting || (telemetry.handbrake && speed > 35));

    if (sliding && telemetry.onHardSurface) {
      this.skidMarks.addTrail(
        telemetry.rearLeftX,
        telemetry.rearLeftY,
        telemetry.rearRightX,
        telemetry.rearRightY,
      );
    } else {
      this.skidMarks.breakTrail();
    }
    this.skidMarks.update(dt);

    if (sliding) this.smoke.emitFromWheels(dt, telemetry);
    else this.smoke.resetBudget();
    this.smoke.update(dt);
  }

  drawSkidMarks(ctx, offsetX, offsetY, view) {
    this.skidMarks.draw(ctx, offsetX, offsetY, view);
  }

  drawSmoke(ctx, offsetX, offsetY, view) {
    this.smoke.draw(ctx, offsetX, offsetY, view);
  }

  get stats() {
    return {
      skidMarks: this.skidMarks.activeCount,
      smoke: this.smoke.activeCount,
    };
  }
}
