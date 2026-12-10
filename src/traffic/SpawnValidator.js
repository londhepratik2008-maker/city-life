import { TileType } from '../world/tileTypes.js';
import { LANE_OFFSET, HEADING_ANGLES, HEADING_VEC, RIGHT_VEC, LEFT_VEC } from './trafficVehicle.js';
import { distanceToStopLine } from './LaneFollowing.js';
import { TRAFFIC_SPAWN_CONFIG, REJECT } from './TrafficSpawnConfig.js';

/**
 * SpawnValidator — every check a civilian spawn point must pass before a
 * vehicle may materialise. Returns the first failure reason (counted by
 * the director for debug) or a validated spot:
 *   { ok:true, spot:{ x, y, angle, headingIndex, tx, ty } }
 *
 * Checks (spec §4): road exists · valid lane for a heading · clear run
 * ahead · footprint fits / not inside solid tile · not inside an
 * intersection · nobody occupying / too close ahead / too close behind ·
 * not on top of the player · not visible on screen · inside spawn radius.
 * The lane math mirrors TrafficVehicle.laneTileFor exactly (same tables).
 */
export class SpawnValidator {
  constructor(world, cfg = TRAFFIC_SPAWN_CONFIG) {
    this.world = world;
    this.cfg = cfg;
  }

  _isRoad(tx, ty) {
    const w = this.world;
    if (tx < 0 || ty < 0 || tx >= w.width || ty >= w.height) return false;
    if (w.tileAt(tx, ty) !== TileType.ROAD) return false;
    const ts = w.tileSize;
    return !w.isSolidAtPixel((tx + 0.5) * ts, (ty + 0.5) * ts);
  }

  /** Same algorithm as TrafficVehicle.laneTileFor (shared vec tables). */
  laneTileFor(tx, ty, hi) {
    let cx = tx;
    let cy = ty;
    const r = LEFT_VEC[hi];
    const f = HEADING_VEC[hi];
    for (let i = 0; i < 3; i++) {
      const nx = cx + r.x;
      const ny = cy + r.y;
      if (!this._isRoad(nx, ny)) break;
      if (!this._isRoad(nx + f.x, ny + f.y)) break;
      if (!this._isRoad(nx - f.x, ny - f.y)) break;
      if (!this._isRoad(nx + f.x * 2, ny + f.y * 2) && !this._isRoad(nx - f.x * 2, ny - f.y * 2)) break;
      cx = nx;
      cy = ny;
    }
    return { x: cx, y: cy };
  }

  _insideIntersection(tx, ty) {
    const rects = this.world.intersections;
    if (!Array.isArray(rects)) return false;
    for (const r of rects) {
      if (tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h) return true;
    }
    return false;
  }

  _viewRect(camera) {
    if (!camera) return null;
    const zoom = camera.zoom || 1;
    const halfW = camera.width / 2 / zoom;
    const halfH = camera.height / 2 / zoom;
    return {
      left: camera.x - halfW,
      right: camera.x + halfW,
      top: camera.y - halfH,
      bottom: camera.y + halfH,
    };
  }

  /**
   * @param candidate {tx, ty, dirX?, dirY?}  (dir = preferred travel vector)
   * @param ctx { type, vehicles, player, camera, spawnRadiusPx }
   */
  validate(candidate, ctx = {}) {
    const cfg = this.cfg;
    const world = this.world;
    const ts = world.tileSize;
    const fail = (reason) => ({ ok: false, reason });
    if (!candidate) return fail(REJECT.NO_ROAD);
    const { tx, ty } = candidate;
    if (tx < 1 || ty < 1 || tx >= world.width - 1 || ty >= world.height - 1) {
      return fail(REJECT.OUT_OF_WORLD);
    }
    if (!this._isRoad(tx, ty)) return fail(REJECT.NO_ROAD);
    if (this._insideIntersection(tx, ty)) return fail(REJECT.INSIDE_INTERSECTION);

    // Candidate headings: road exits, best-aligned with the preferred
    // direction first (random tie-break so retries explore lanes).
    const headings = [];
    for (let hi = 0; hi < 4; hi++) {
      const v = HEADING_VEC[hi];
      if (this._isRoad(tx + v.x, ty + v.y)) headings.push(hi);
    }
    if (!headings.length) return fail(REJECT.NO_HEADING);
    const pref = candidate.dirX !== undefined && candidate.dirY !== undefined
      ? { x: candidate.dirX, y: candidate.dirY }
      : null;
    headings.sort((a, b) => {
      const score = (hi) => (pref ? HEADING_VEC[hi].x * pref.x + HEADING_VEC[hi].y * pref.y : 0) + Math.random() * 0.01;
      return score(b) - score(a);
    });

    const type = ctx.type || null;
    const hw = type?.dims?.hw ?? 11;
    const hl = type?.dims?.hl ?? 21;
    const vehicles = ctx.vehicles || [];
    const player = ctx.player || null;
    const view = this._viewRect(ctx.camera);
    const margin = cfg.visibilityMarginPx;
    let firstReason = REJECT.NO_HEADING;

    for (const hi of headings) {
      const f = HEADING_VEC[hi];
      const r = RIGHT_VEC[hi];
      const lane = this.laneTileFor(tx, ty, hi);

      // Clear run ahead from the lane tile.
      if (!this._isRoad(lane.x + f.x, lane.y + f.y) || !this._isRoad(lane.x + f.x * 2, lane.y + f.y * 2)) {
        firstReason = firstReason === REJECT.NO_HEADING ? REJECT.LANE_AHEAD_BLOCKED : firstReason;
        continue;
      }
      if (this._insideIntersection(lane.x, lane.y)) {
        firstReason = firstReason === REJECT.NO_HEADING ? REJECT.INSIDE_INTERSECTION : firstReason;
        continue;
      }

      const px = (lane.x + 0.5) * ts + LEFT_VEC[hi].x * LANE_OFFSET;
      const py = (lane.y + 0.5) * ts + LEFT_VEC[hi].y * LANE_OFFSET;

      if (world.isSolidAtPixel(px, py)) { firstReason = REJECT.INSIDE_SOLID; continue; }

      // Footprint fits: all four corners clear of solid tiles.
      let footprintOk = true;
      for (const sf of [1, -1]) {
        for (const sr of [1, -1]) {
          const cx = px + f.x * hl * sf + r.x * hw * sr;
          const cy = py + f.y * hl * sf + r.y * hw * sr;
          if (world.isSolidAtPixel(cx, cy)) { footprintOk = false; break; }
        }
        if (!footprintOk) break;
      }
      if (!footprintOk) { if (firstReason === REJECT.NO_HEADING) firstReason = REJECT.FOOTPRINT_OFF_ROAD; continue; }

      // Nobody there / too close ahead / too close behind.
      let blocked = null;
      for (const v of vehicles) {
        const dx = v.x - px;
        const dy = v.y - py;
        const d = Math.hypot(dx, dy);
        if (d < cfg.occupiedRadiusPx) { blocked = REJECT.OCCUPIED; break; }
        const forward = dx * f.x + dy * f.y;
        const lateral = Math.abs(dx * r.x + dy * r.y);
        if (lateral < cfg.corridorHalfWidthPx && forward > 0 && forward < cfg.aheadGapPx) { blocked = REJECT.TOO_CLOSE_AHEAD; break; }
        if (lateral < cfg.corridorHalfWidthPx && forward < 0 && forward > -cfg.behindGapPx) { blocked = REJECT.TOO_CLOSE_BEHIND; break; }
      }
      if (blocked) { if (firstReason === REJECT.NO_HEADING) firstReason = blocked; continue; }

      // Never spawn boxed-in right before a junction entry: at cruise
      // speed the car could not stop for a red without overshooting in.
      if (Array.isArray(world.intersections)) {
        let tooClose = false;
        for (const r of world.intersections) {
          const d = distanceToStopLine({ x: px, y: py, headingIndex: hi, halfLength: hl }, r, ts, 10);
          if (d >= -10 && d < 70) { tooClose = true; break; }
        }
        if (tooClose) { if (firstReason === REJECT.NO_HEADING) firstReason = REJECT.TOO_CLOSE_JUNCTION; continue; }
      }

      // Never materialise on top of the player.
      if (player && Number.isFinite(player.x) && Math.hypot(player.x - px, player.y - py) < cfg.playerMinDistPx) {
        if (firstReason === REJECT.NO_HEADING) firstReason = REJECT.TOO_CLOSE_PLAYER;
        continue;
      }

      // Inside the spawn radius (when a camera is known).
      if (ctx.camera && ctx.spawnRadiusPx) {
        const d = Math.hypot(px - ctx.camera.x, py - ctx.camera.y);
        if (d > ctx.spawnRadiusPx) {
          if (firstReason === REJECT.NO_HEADING) firstReason = REJECT.OUTSIDE_SPAWN_RADIUS;
          continue;
        }
      }

      // Not visibly pop-in: outside the viewport rect (+ margin).
      if (view && px > view.left - margin && px < view.right + margin && py > view.top - margin && py < view.bottom + margin) {
        if (firstReason === REJECT.NO_HEADING) firstReason = REJECT.VISIBLE;
        continue;
      }

      return {
        ok: true,
        spot: { x: px, y: py, angle: HEADING_ANGLES[hi], headingIndex: hi, tx: lane.x, ty: lane.y },
      };
    }
    return fail(firstReason);
  }
}
