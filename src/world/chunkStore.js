import {
  CHUNK_TILES, CORE_OFFSET, chunkCoordForTile, chunkKey, chunkRangeForTileRect,
} from './worldSpace.js';

/**
 * Sparse chunk store for the expanded world (Master World Expansion Part 3).
 *
 * Only MATERIALIZED chunks exist in memory; everything else is ungenerated
 * (tileAtExpanded → null). Right now the only materialized chunks are the
 * 30 that intersect the preserved core city, sliced verbatim from the
 * existing generator's arrays — the running engine still uses the original
 * contiguous World; this store is the migration foundation future sector
 * generators and the visible-region loader will build on. Buildings/props
 * are registered in every chunk their footprint overlaps (dedupe by Set
 * when a consumer union-queries chunks).
 */
export class ChunkStore {
  constructor() {
    this.chunks = new Map(); // chunkKey -> chunk record
  }

  get generatedCount() { return this.chunks.size; }

  /** Slice the existing core city into anchored chunk records. */
  materializeCoreCity(city) {
    const W = city.width;
    const H = city.height;
    const ox = CORE_OFFSET.x;
    const oy = CORE_OFFSET.y;
    const range = chunkRangeForTileRect(ox, oy, ox + W, oy + H);
    for (let cy = range.cy0; cy <= range.cy1; cy++) {
      for (let cx = range.cx0; cx <= range.cx1; cx++) {
        const ex0 = Math.max(cx * CHUNK_TILES, ox);
        const ey0 = Math.max(cy * CHUNK_TILES, oy);
        const ex1 = Math.min((cx + 1) * CHUNK_TILES, ox + W);
        const ey1 = Math.min((cy + 1) * CHUNK_TILES, oy + H);
        if (ex1 <= ex0 || ey1 <= ey0) continue;
        const w = ex1 - ex0;
        const h = ey1 - ey0;
        const copyPlane = (plane) => {
          const out = new Uint8Array(w * h);
          for (let y = 0; y < h; y++) {
            const rowStart = (ey0 - oy + y) * W + (ex0 - ox);
            out.set(plane.subarray(rowStart, rowStart + w), y * w);
          }
          return out;
        };
        const lx0 = ex0 - ox, ly0 = ey0 - oy, lx1 = lx0 + w, ly1 = ly0 + h;
        this.chunks.set(chunkKey(cx, cy), {
          cx, cy, x: ex0, y: ey0, w, h,
          terrain: copyPlane(city.terrain),
          variant: copyPlane(city.variant),
          blocked: copyPlane(city.blocked),
          buildings: (city.buildings || []).filter((b) => b.x < lx1 && b.x + b.w > lx0 && b.y < ly1 && b.y + b.h > ly0),
          props: (city.props || []).filter((p) => p.tx >= lx0 && p.tx < lx1 && p.ty >= ly0 && p.ty < ly1),
        });
      }
    }
    return this;
  }

  chunkAtTile(ex, ey) {
    const { cx, cy } = chunkCoordForTile(ex, ey);
    return this.chunks.get(chunkKey(cx, cy)) || null;
  }

  isGenerated(ex, ey) {
    const c = this.chunkAtTile(ex, ey);
    return !!c && ex >= c.x && ex < c.x + c.w && ey >= c.y && ey < c.y + c.h;
  }

  /** Terrain at an expanded tile, or null when ungenerated (sparse proof). */
  tileAtExpanded(ex, ey) {
    const c = this.chunkAtTile(ex, ey);
    if (!c) return null;
    const lx = ex - c.x;
    const ly = ey - c.y;
    if (lx < 0 || ly < 0 || lx >= c.w || ly >= c.h) return null;
    return c.terrain[ly * c.w + lx];
  }

  /** Unique buildings registered across all materialized chunks. */
  allBuildings() {
    const seen = new Set();
    for (const c of this.chunks.values()) for (const b of c.buildings) seen.add(b);
    return [...seen];
  }
}
