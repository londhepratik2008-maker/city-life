const MAX_SEGMENTS = 720;
const SEGMENT_LIFE = 7.5; // seconds before a mark fully fades
const MIN_STEP = 1.5; // px of wheel travel before a new segment
const MAX_JUMP = 90; // ignore teleports / respawns

/**
 * Fixed-size ring buffer of ground-plane skid segments.
 *
 * Nothing is allocated while driving: every segment object is created once and
 * reused. Segments fade individually on a lifetime timer and are batched by
 * alpha when drawn to keep canvas state changes cheap.
 */
export class SkidMarks {
  constructor() {
    this.segments = Array.from({ length: MAX_SEGMENTS }, () => ({
      active: false,
      x1: 0,
      y1: 0,
      x2: 0,
      y2: 0,
      life: 0,
      maxLife: SEGMENT_LIFE,
    }));
    this.cursor = 0;
    this.prevValid = false;
    this.prevLeftX = 0;
    this.prevLeftY = 0;
    this.prevRightX = 0;
    this.prevRightY = 0;
    this.batches = Array.from({ length: 6 }, () => []);
  }

  reset() {
    for (const segment of this.segments) segment.active = false;
    this.cursor = 0;
    this.prevValid = false;
  }

  /** Stop connecting the next wheel sample to the previous one. */
  breakTrail() {
    this.prevValid = false;
  }

  /**
   * Add both rear-wheel marks for this sample. Consecutive samples are joined
   * into short segments so the trail stays continuous at any frame rate.
   */
  addTrail(leftX, leftY, rightX, rightY) {
    if (!this.prevValid) {
      this.prevLeftX = leftX;
      this.prevLeftY = leftY;
      this.prevRightX = rightX;
      this.prevRightY = rightY;
      this.prevValid = true;
      return;
    }

    const travelled = Math.hypot(leftX - this.prevLeftX, leftY - this.prevLeftY);
    if (travelled < MIN_STEP) return;
    if (travelled > MAX_JUMP) {
      this.prevLeftX = leftX;
      this.prevLeftY = leftY;
      this.prevRightX = rightX;
      this.prevRightY = rightY;
      return;
    }

    this._push(this.prevLeftX, this.prevLeftY, leftX, leftY);
    this._push(this.prevRightX, this.prevRightY, rightX, rightY);

    this.prevLeftX = leftX;
    this.prevLeftY = leftY;
    this.prevRightX = rightX;
    this.prevRightY = rightY;
  }

  _push(x1, y1, x2, y2) {
    const segment = this.segments[this.cursor];
    this.cursor = (this.cursor + 1) % MAX_SEGMENTS;
    segment.active = true;
    segment.x1 = x1;
    segment.y1 = y1;
    segment.x2 = x2;
    segment.y2 = y2;
    segment.life = SEGMENT_LIFE;
  }

  update(dt) {
    for (const segment of this.segments) {
      if (!segment.active) continue;
      segment.life -= dt;
      if (segment.life <= 0) segment.active = false;
    }
  }

  draw(ctx, offsetX, offsetY, view) {
    for (const batch of this.batches) batch.length = 0;

    const margin = 48;
    for (const segment of this.segments) {
      if (!segment.active) continue;
      const x1 = segment.x1 - offsetX;
      const y1 = segment.y1 - offsetY;
      const x2 = segment.x2 - offsetX;
      const y2 = segment.y2 - offsetY;

      if (
        (x1 < -margin && x2 < -margin) ||
        (x1 > view.w + margin && x2 > view.w + margin) ||
        (y1 < -margin && y2 < -margin) ||
        (y1 > view.h + margin && y2 > view.h + margin)
      ) {
        continue;
      }

      const lifeRatio = segment.life / segment.maxLife;
      let bucket = Math.floor(lifeRatio * this.batches.length);
      if (bucket < 0) bucket = 0;
      else if (bucket >= this.batches.length) bucket = this.batches.length - 1;
      const batch = this.batches[bucket];
      batch.push(x1, y1, x2, y2);
    }

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineWidth = 4.5;
    for (let i = 0; i < this.batches.length; i++) {
      const batch = this.batches[i];
      if (batch.length === 0) continue;
      const alpha = ((i + 1) / this.batches.length) * 0.55;
      ctx.strokeStyle = `rgba(18, 17, 16, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      for (let j = 0; j < batch.length; j += 4) {
        ctx.moveTo(batch[j], batch[j + 1]);
        ctx.lineTo(batch[j + 2], batch[j + 3]);
      }
      ctx.stroke();
    }
    ctx.restore();
  }

  get activeCount() {
    let count = 0;
    for (const segment of this.segments) if (segment.active) count++;
    return count;
  }
}
