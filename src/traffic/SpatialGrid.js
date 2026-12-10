/**
 * SpatialGrid — uniform-grid spatial partition for vehicle queries.
 *
 * Rebuilt each frame from the live vehicle list (≤ ~40 entries, so the
 * win is in candidate reduction for perception/separation/junction
 * checks rather than raw count). Cell size should exceed the largest
 * query radius used against it (perception lookahead ~170px → 176px).
 */
export class SpatialGrid {
  constructor(cellSize = 176) {
    this.cellSize = cellSize;
    this._cells = new Map(); // "cx,cy" -> vehicle[]
    this._all = [];
  }

  clear() {
    this._cells.clear();
    this._all.length = 0;
  }

  _key(cx, cy) {
    return `${cx},${cy}`;
  }

  add(v) {
    const cx = Math.floor(v.x / this.cellSize);
    const cy = Math.floor(v.y / this.cellSize);
    const key = this._key(cx, cy);
    let cell = this._cells.get(key);
    if (!cell) {
      cell = [];
      this._cells.set(key, cell);
    }
    cell.push(v);
    this._all.push(v);
  }

  addAll(vehicles) {
    this.clear();
    for (const v of vehicles) this.add(v);
    return this;
  }

  /** All vehicles in cells overlapped by circle (x,y,r), deduped. */
  queryCircle(x, y, r) {
    const cs = this.cellSize;
    const minCx = Math.floor((x - r) / cs);
    const maxCx = Math.floor((x + r) / cs);
    const minCy = Math.floor((y - r) / cs);
    const maxCy = Math.floor((y + r) / cs);
    const out = [];
    const seen = new Set();
    for (let cy = minCy; cy <= maxCy; cy++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const cell = this._cells.get(this._key(cx, cy));
        if (!cell) continue;
        for (const v of cell) {
          if (seen.has(v)) continue;
          seen.add(v);
          if (Math.hypot(v.x - x, v.y - y) <= r) out.push(v);
        }
      }
    }
    return out;
  }

  /** Invoke cb(a,b) once for every pair within `radius` (dedupe by order). */
  pairsWithin(radius, cb) {
    const r2 = radius * radius;
    for (const a of this._all) {
      const near = this.queryCircle(a.x, a.y, radius);
      for (const b of near) {
        if (b === a) continue;
        // Emit each unordered pair once: only when b comes after a in _all.
        if (this._all.indexOf(b) <= this._all.indexOf(a)) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        if (dx * dx + dy * dy <= r2) cb(a, b);
      }
    }
  }

  get size() {
    return this._all.length;
  }
}
