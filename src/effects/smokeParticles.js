const MAX_PARTICLES = 180;
const SMOKE_SIZE = 64;

/**
 * Pooled tyre-smoke particles for drifting and handbrake locks.
 *
 * Particles are preallocated, spawn from a time-based emission budget (so the
 * density is frame-rate independent), and draw with one pre-rendered soft puff.
 * No canvases or particle objects are created during gameplay.
 */
export class SmokeParticles {
  constructor() {
    this.particles = Array.from({ length: MAX_PARTICLES }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      life: 0,
      maxLife: 1,
      size: 0,
      growth: 0,
      strength: 0,
    }));
    this.cursor = 0;
    this.budget = 0;
    this.side = false;
    this.sprite = createSmokeSprite();
  }

  reset() {
    for (const particle of this.particles) particle.active = false;
    this.cursor = 0;
    this.budget = 0;
  }

  resetBudget() {
    this.budget = 0;
  }

  /**
   * Emit from the rear wheels. Uses telemetry supplied by the player facade,
   * never the physics object itself.
   */
  emitFromWheels(dt, telemetry) {
    const speed = telemetry.totalSpeed;
    const active =
      speed > 25 &&
      (telemetry.drifting || (telemetry.handbrake && speed > 35));

    if (!active) {
      this.budget = 0;
      return;
    }

    const rate =
      16 + telemetry.driftIntensity * 52 + (telemetry.handbrake ? 10 : 0);
    this.budget += rate * dt;

    let guard = 0;
    while (this.budget >= 1 && guard++ < 8) {
      this.budget -= 1;
      this.side = !this.side;

      const wheelX = this.side ? telemetry.rearLeftX : telemetry.rearRightX;
      const wheelY = this.side ? telemetry.rearLeftY : telemetry.rearRightY;

      // Right vector from the supplied heading.
      const rightX = -telemetry.forwardY;
      const rightY = telemetry.forwardX;

      const backward = 18 + Math.random() * 55;
      const sideways = (Math.random() - 0.5) * 80;
      const vx = -telemetry.forwardX * backward + rightX * sideways;
      const vy = -telemetry.forwardY * backward + rightY * sideways;

      this.emit(
        wheelX + (Math.random() - 0.5) * 8,
        wheelY + (Math.random() - 0.5) * 8,
        vx,
        vy,
        telemetry.driftIntensity,
      );
    }
  }

  emit(x, y, vx, vy, strength) {
    const particle = this.particles[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_PARTICLES;

    particle.active = true;
    particle.x = x;
    particle.y = y;
    particle.vx = vx;
    particle.vy = vy;
    particle.maxLife = 0.8 + Math.random() * 0.9;
    particle.life = particle.maxLife;
    particle.size = 8 + Math.random() * 10;
    particle.growth = 26 + Math.random() * 34;
    particle.strength = 0.45 + strength * 0.55;
  }

  update(dt) {
    const drag = Math.exp(-1.8 * dt);
    for (const particle of this.particles) {
      if (!particle.active) continue;
      particle.life -= dt;
      if (particle.life <= 0) {
        particle.active = false;
        continue;
      }
      particle.x += particle.vx * dt;
      particle.y += particle.vy * dt;
      particle.vx *= drag;
      particle.vy *= drag;
      particle.size += particle.growth * dt;
    }
  }

  draw(ctx, offsetX, offsetY, view) {
    ctx.save();
    const sprite = this.sprite;
    if (!sprite) { ctx.restore(); return; }
    for (const particle of this.particles) {
      if (!particle.active) continue;
      const screenX = particle.x - offsetX;
      const screenY = particle.y - offsetY;
      const size = Math.round(particle.size);
      const half = size / 2;
      if (
        screenX + half < 0 ||
        screenX - half > view.w ||
        screenY + half < 0 ||
        screenY - half > view.h
      ) {
        continue;
      }

      const age = 1 - particle.life / particle.maxLife;
      const fade = Math.min(1, age * 5) * (1 - age);
      ctx.globalAlpha = Math.max(0, fade * 0.55 * particle.strength);
      ctx.drawImage(
        sprite,
        Math.round(screenX - half),
        Math.round(screenY - half),
        size,
        size,
      );
    }
    ctx.restore();
  }

  get activeCount() {
    let count = 0;
    for (const particle of this.particles) if (particle.active) count++;
    return count;
  }
}

/** One-time soft puff, drawn many times with per-particle alpha/scale. */
function createSmokeSprite() {
  const canvas = document.createElement('canvas');
  canvas.width = SMOKE_SIZE;
  canvas.height = SMOKE_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx || typeof ctx.createRadialGradient !== 'function') return null; // headless stubs
  const centre = SMOKE_SIZE / 2;
  const gradient = ctx.createRadialGradient(
    centre,
    centre,
    2,
    centre,
    centre,
    centre - 2,
  );
  gradient.addColorStop(0, 'rgba(232, 232, 226, 0.72)');
  gradient.addColorStop(0.45, 'rgba(214, 214, 208, 0.34)');
  gradient.addColorStop(1, 'rgba(196, 196, 190, 0)');
  ctx.fillStyle = gradient;
  ctx.beginPath();
  ctx.arc(centre, centre, centre - 2, 0, Math.PI * 2);
  ctx.fill();
  return canvas;
}
