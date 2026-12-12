/**
 * Master World Expansion — expanded coordinate space (Parts 3–4).
 *
 * DECISION (see docs/WORLD-EXPANSION-PLAN.md): the proposed 2048×2048
 * source-unit world (= 16,384×16,384 tiles at 0.125 units/tile) is adopted
 * as a SPARSE, CHUNKED coordinate space — never as an eagerly allocated
 * grid. The existing 320×224 city is preserved byte-for-byte at local
 * coordinates and anchored into the expanded space at CORE_OFFSET, taken
 * from the minimum corner of the provisional "existing city core" sector
 * (211, 215 source units × 8 tiles/unit). No existing geometry is resized
 * or relocated; expanded coords = core-local coords + CORE_OFFSET.
 */

import { CONFIG } from '../core/config.js';

export const TILE_PX = 32; // existing visual scale — unchanged
export const SOURCE_UNITS_PER_TILE = 0.125;
export const TARGET_SOURCE_UNITS = 2048;
export const TARGET_TILES = 16384; // per axis, conceptual canvas only
export const CHUNK_TILES = 64; // sparse generation unit (64×64 tiles)
// Existing city size, sourced from CONFIG so the anchor can never drift
// from the generated world dimensions.
export const CORE_TILES = Object.freeze({ w: CONFIG.world.width, h: CONFIG.world.height });
export const CORE_OFFSET = Object.freeze({ x: 1688, y: 1720 }); // = (211,215) source units

/** Source units → tiles (×8). */
export function sourceToTile(units) { return units * 8; }

/** Tiles → source units. */
export function tileToSource(tiles) { return tiles * SOURCE_UNITS_PER_TILE; }

/** Core-local tile → expanded-space tile. */
export function coreToExpanded(lx, ly) {
  return { x: lx + CORE_OFFSET.x, y: ly + CORE_OFFSET.y };
}

/** Expanded-space tile → core-local tile (may be outside the core city). */
export function expandedToCore(ex, ey) {
  return { x: ex - CORE_OFFSET.x, y: ey - CORE_OFFSET.y };
}

/** Is an expanded tile inside the preserved core city rect? */
export function isCoreExpandedTile(ex, ey) {
  return ex >= CORE_OFFSET.x && ex < CORE_OFFSET.x + CORE_TILES.w
    && ey >= CORE_OFFSET.y && ey < CORE_OFFSET.y + CORE_TILES.h;
}

/** Chunk coordinates containing an expanded tile. */
export function chunkCoordForTile(ex, ey) {
  return { cx: Math.floor(ex / CHUNK_TILES), cy: Math.floor(ey / CHUNK_TILES) };
}

export function chunkKey(cx, cy) { return `${cx},${cy}`; }

/** Inclusive chunk range covering tile rect [x0,x1)×[y0,y1). */
export function chunkRangeForTileRect(x0, y0, x1, y1) {
  const a = chunkCoordForTile(x0, y0);
  const b = chunkCoordForTile(x1 - 1, y1 - 1);
  return { cx0: a.cx, cy0: a.cy, cx1: b.cx, cy1: b.cy };
}

/** Expanded tile rect of the preserved core city: {x0,y0,x1,y1} (max exclusive). */
export function coreExpandedRect() {
  return {
    x0: CORE_OFFSET.x,
    y0: CORE_OFFSET.y,
    x1: CORE_OFFSET.x + CORE_TILES.w,
    y1: CORE_OFFSET.y + CORE_TILES.h,
  };
}
