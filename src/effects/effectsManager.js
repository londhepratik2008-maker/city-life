import { SkidMarks } from './skidMarks.js';
import { SmokeParticles } from './smokeParticles.js';
import { EXPLOSION_SETS } from './explosionAtlas.js';

const EXPLOSION_SET_IDS = Object.keys(EXPLOSION_SETS);

/**
 * Owns the visual consequences of losing traction.
 *
 * The manager only consumes a plain telemetry snapshot (position, wheel
 * positions, slip intensity, surface) produced by the player facade; it has no
 * dependency on the vehicle physics module and can be driven by any entity.
 */
export class EffectsManager {
  constructor(world, assets = null) {
    this.world = world;
    this.skidMarks = new SkidMarks();
    this.smoke = new SmokeParticles();
    this.sparks = []; // Phase 15 collision feedback particles
    this.explosions = []; // Phase 16 blast animations {x,y,t,dur,set,scale}
    this.flames = []; // Phase 16 vehicle fire particles {x,y,vx,vy,life}
    this._atlas = assets && typeof assets.sprite === 'function' ? assets.sprite('explosionAtlas') : null;
  }

  reset() {
    this.skidMarks.reset();
    this.smoke.reset();
    this.sparks.length = 0;
    this.explosions.length = 0;
    this.flames.length = 0;
  }

  /** Phase 16: detonate a blast animation at a world point. */
  spawnExplosion(x, y, { scale = 1 } = {}) {
    const set = EXPLOSION_SET_IDS[Math.floor(Math.random() * EXPLOSION_SET_IDS.length)] || '01';
    this.explosions.push({ x, y, t: 0, dur: 0.85, set, scale, rot: Math.random() * Math.PI * 2 });
    if (this.explosions.length > 8) this.explosions.shift();
    this.spawnSparks(x, y, 18);
  }

  _updateExplosions(dt, burning = []) {
    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const e = this.explosions[i];
      e.t += dt;
      if (e.t >= e.dur) this.explosions.splice(i, 1);
    }
    // Flame particles from burning vehicles (damage >= 65).
    for (const v of burning) {
      if (!v || !Number.isFinite(v.x)) continue;
      const n = v.damage >= 100 ? 2 : 1;
      for (let i = 0; i < n; i++) {
        if (Math.random() < 0.75) {
          this.flames.push({
            x: v.x + (Math.random() * 2 - 1) * 8,
            y: v.y + (Math.random() * 2 - 1) * 6 - 4,
            vx: (Math.random() * 2 - 1) * 8,
            vy: -30 - Math.random() * 35,
            life: 0,
            maxLife: 0.3 + Math.random() * 0.25,
            big: v.damage >= 100,
          });
        }
      }
    }
    if (this.flames.length > 260) this.flames.splice(0, this.flames.length - 260);
    for (let i = this.flames.length - 1; i >= 0; i--) {
      const f = this.flames[i];
      f.life += dt;
      f.x += f.vx * dt;
      f.y += f.vy * dt;
      if (f.life >= f.maxLife) this.flames.splice(i, 1);
    }
  }

  /** Burst of impact sparks at a world point (collision feedback). */
  spawnSparks(x, y, count = 10) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 40 + Math.random() * 130;
      this.sparks.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, maxLife: 0.25 + Math.random() * 0.3 });
    }
    if (this.sparks.length > 90) this.sparks.splice(0, this.sparks.length - 90);
  }

  _updateSparks(dt) {
    for (let i = this.sparks.length - 1; i >= 0; i--) {
      const s = this.sparks[i];
      s.life += dt;
      s.x += s.vx * dt;
      s.y += s.vy * dt;
      s.vy += 260 * dt; // gravity settle
      s.vx *= (1 - dt * 2.2);
      if (s.life >= s.maxLife) this.sparks.splice(i, 1);
    }
  }

  update(dt, telemetry, burning = []) {
    this._updateExplosions(dt, burning);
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
    this._updateSparks(dt);
  }

  drawSkidMarks(ctx, offsetX, offsetY, view) {
    this.skidMarks.draw(ctx, offsetX, offsetY, view);
  }

  drawSmoke(ctx, offsetX, offsetY, view) {
    this.smoke.draw(ctx, offsetX, offsetY, view);
    this._drawFlames(ctx, offsetX, offsetY, view);
    this._drawExplosions(ctx, offsetX, offsetY, view);
    // Phase 15 impact sparks.
    if (this.sparks.length) {
      ctx.save();
      for (const s of this.sparks) {
        const x = Math.round(s.x - offsetX);
        const y = Math.round(s.y - offsetY);
        if (x < -10 || y < -10 || x > view.w + 10 || y > view.h + 10) continue;
        const a = 1 - s.life / s.maxLife;
        ctx.strokeStyle = `rgba(255,${Math.round(170 + 60 * a)},80,${a.toFixed(2)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - s.vx * 0.03, y - s.vy * 0.03);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawFlames(ctx, offsetX, offsetY, view) {
    if (!this.flames.length) return;
    ctx.save();
    for (const f of this.flames) {
      const x = Math.round(f.x - offsetX);
      const y = Math.round(f.y - offsetY);
      if (x < -12 || y < -12 || x > view.w + 12 || y > view.h + 12) continue;
      const p = 1 - f.life / f.maxLife;
      const r = (f.big ? 7 : 5) * p + 1;
      ctx.fillStyle = p > 0.55 ? `rgba(255,${Math.round(120 + 90 * p)},30,${(0.85 * p).toFixed(2)})` : `rgba(255,70,20,${(0.8 * p).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawExplosions(ctx, offsetX, offsetY, view) {
    if (!this.explosions.length) return;
    ctx.save();
    for (const e of this.explosions) {
      const x = e.x - offsetX;
      const y = e.y - offsetY;
      if (x < -220 || y < -220 || x > view.w + 220 || y > view.h + 220) continue;
      const p = Math.min(1, e.t / e.dur);
      const ease = 1 - Math.pow(1 - p, 2.2);
      // Shockwave ring + core flash (procedural, under the sprite frames).
      ctx.strokeStyle = `rgba(255,190,90,${(0.55 * (1 - p)).toFixed(3)})`;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(x, y, 14 + ease * 120 * e.scale, 0, Math.PI * 2);
      ctx.stroke();
      if (p < 0.22) {
        ctx.fillStyle = `rgba(255,230,170,${(0.5 * (1 - p / 0.22)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, 46 * e.scale, 0, Math.PI * 2);
        ctx.fill();
      }
      const frames = EXPLOSION_SETS[e.set];
      if (this._atlas && frames && frames.length) {
        const fi = Math.min(frames.length - 1, Math.floor(p * frames.length));
        const [sx, sy, sw, sh, ox, oy, srcW, srcH] = frames[fi];
        const dest = 165 * e.scale * (0.45 + 0.55 * ease);
        const k = dest / Math.max(1, srcW);
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(e.rot);
        ctx.globalAlpha = p < 0.8 ? 1 : 1 - (p - 0.8) / 0.2;
        ctx.drawImage(this._atlas, sx, sy, sw, sh, -dest / 2 + ox * k, -dest * (srcH / srcW) / 2 + oy * k, sw * k, sh * k);
        ctx.restore();
      } else {
        // Procedural fallback when the atlas is unavailable.
        ctx.fillStyle = `rgba(255,${Math.round(140 * (1 - p) + 60)},30,${(0.8 * (1 - p)).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(x, y, 20 + ease * 55 * e.scale, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  get stats() {
    return {
      skidMarks: this.skidMarks.activeCount,
      smoke: this.smoke.activeCount,
      explosions: this.explosions.length,
      flames: this.flames.length,
    };
  }
}
