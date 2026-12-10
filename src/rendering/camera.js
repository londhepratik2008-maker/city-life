import { CONFIG } from '../core/config.js';
import { clamp, damp } from '../core/math.js';

/**
 * Smooth follow camera. Keeps the car near screen centre, adds a small
 * velocity look-ahead and clamps to the world so no boundary gaps appear.
 */
export class Camera {
  constructor(world, viewportWidth = 1, viewportHeight = 1) {
    this.world = world;
    this.width = viewportWidth;
    this.height = viewportHeight;
    this.x = world.spawn.x;
    this.y = world.spawn.y;
    this.lookX = 0;
    this.lookY = 0;
    this.zoom = 1;
    this.shake = 0;
    this.shakeX = 0;
    this.shakeY = 0;
  }

  setViewport(width, height) {
    this.width = width;
    this.height = height;
    this.clampToWorld();
  }

  snapTo(target) {
    this.x = target.x;
    this.y = target.y;
    this.lookX = 0;
    this.lookY = 0;
    this.clampToWorld();
  }

  update(dt, target) {
    const cfg = CONFIG.camera;

    const aheadX = target.forwardX * target.speed * cfg.lookAhead;
    const aheadY = target.forwardY * target.speed * cfg.lookAhead;
    this.lookX = damp(this.lookX, aheadX, cfg.lookAheadSmoothing, dt);
    this.lookY = damp(this.lookY, aheadY, cfg.lookAheadSmoothing, dt);

    const desiredX = target.x + this.lookX;
    const desiredY = target.y + this.lookY;
    this.x = damp(this.x, desiredX, cfg.smoothing, dt);
    this.y = damp(this.y, desiredY, cfg.smoothing, dt);

    this.clampToWorld();

    if (this.shake > 0) {
      this.shake = Math.max(0, this.shake - dt * 2.4);
      const amount = this.shake * 2.4;
      this.shakeX = (Math.random() * 2 - 1) * amount;
      this.shakeY = (Math.random() * 2 - 1) * amount;
    } else {
      this.shakeX = 0;
      this.shakeY = 0;
    }
  }

  clampToWorld() {
    const worldW = this.world.width * this.world.tileSize;
    const worldH = this.world.height * this.world.tileSize;
    const halfW = this.width / 2 / this.zoom;
    const halfH = this.height / 2 / this.zoom;

    if (this.width / this.zoom >= worldW) this.x = worldW / 2;
    else this.x = clamp(this.x, halfW, worldW - halfW);

    if (this.height / this.zoom >= worldH) this.y = worldH / 2;
    else this.y = clamp(this.y, halfH, worldH - halfH);
  }

  /** Integer world offset used for crisp pixel rendering. */
  get offsetX() {
    return Math.round(this.x + this.shakeX - this.width / 2 / this.zoom);
  }

  get offsetY() {
    return Math.round(this.y + this.shakeY - this.height / 2 / this.zoom);
  }

  get view() {
    return {
      x: this.offsetX,
      y: this.offsetY,
      w: this.width / this.zoom,
      h: this.height / this.zoom,
      left: this.offsetX,
      top: this.offsetY,
      right: this.offsetX + this.width / this.zoom,
      bottom: this.offsetY + this.height / this.zoom,
    };
  }

  worldToScreen(wx, wy) {
    return { x: wx - this.offsetX, y: wy - this.offsetY };
  }

  screenToWorld(sx, sy) {
    return { x: sx + this.offsetX, y: sy + this.offsetY };
  }
}
