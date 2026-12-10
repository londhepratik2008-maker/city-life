import { TileType } from '../world/tileTypes.js';
import { LANE_OFFSET, HEADING_VEC, RIGHT_VEC, LEFT_VEC } from './trafficVehicle.js';

/**
 * LaneFollowing — pure lane/road geometry helpers shared by the traffic
 * simulation (perception, signals, queues). The steering itself stays in
 * TrafficVehicle (smooth tile-waypoint following with per-type turn rates);
 * this module answers geometric questions about lanes and junctions.
 * Left-hand traffic throughout, matching TrafficVehicle.
 */
export { HEADING_VEC, RIGHT_VEC, LEFT_VEC };

export function isRoadTile(world, tx, ty) {
  if (tx < 0 || ty < 0 || tx >= world.width || ty >= world.height) return false;
  if (world.tileAt(tx, ty) !== TileType.ROAD) return false;
  const ts = world.tileSize;
  return !world.isSolidAtPixel((tx + 0.5) * ts, (ty + 0.5) * ts);
}

/** Same lane-selection algorithm as TrafficVehicle.laneTileFor. */
export function laneTileFor(world, tx, ty, hi) {
  let cx = tx;
  let cy = ty;
  const r = LEFT_VEC[hi];
  const f = HEADING_VEC[hi];
  for (let i = 0; i < 3; i++) {
    const nx = cx + r.x;
    const ny = cy + r.y;
    if (!isRoadTile(world, nx, ny)) break;
    if (!isRoadTile(world, nx + f.x, ny + f.y)) break;
    if (!isRoadTile(world, nx - f.x, ny - f.y)) break;
    if (!isRoadTile(world, nx + f.x * 2, ny + f.y * 2) && !isRoadTile(world, nx - f.x * 2, ny - f.y * 2)) break;
    cx = nx;
    cy = ny;
  }
  return { x: cx, y: cy };
}

export function exitsAt(world, tx, ty) {
  const exits = [];
  for (let hi = 0; hi < 4; hi++) {
    const v = HEADING_VEC[hi];
    if (isRoadTile(world, tx + v.x, ty + v.y)) exits.push(hi);
  }
  return exits;
}

/** Pixel centre of the lane tile for (tx,ty,heading). */
export function laneCenterPx(world, tx, ty, hi) {
  const ts = world.tileSize;
  const lane = laneTileFor(world, tx, ty, hi);
  const r = LEFT_VEC[hi];
  return {
    x: (lane.x + 0.5) * ts + r.x * LANE_OFFSET,
    y: (lane.y + 0.5) * ts + r.y * LANE_OFFSET,
    tx: lane.x,
    ty: lane.y,
  };
}

/** Heading index whose cardinal direction best matches unit vec (x,y). */
export function cardinalHeading(x, y) {
  let best = 0;
  let bestDot = -Infinity;
  for (let hi = 0; hi < 4; hi++) {
    const dot = HEADING_VEC[hi].x * x + HEADING_VEC[hi].y * y;
    if (dot > bestDot) { bestDot = dot; best = hi; }
  }
  return best;
}

/* ------------------------------------------------- intersection geometry */

/** Intersection rect (tiles) -> pixel bounds. */
export function rectPx(rect, ts) {
  return {
    left: rect.x * ts,
    top: rect.y * ts,
    right: (rect.x + rect.w) * ts,
    bottom: (rect.y + rect.h) * ts,
  };
}

export function pointInRectPx(px, py, bounds, expand = 0) {
  return (
    px >= bounds.left - expand && px <= bounds.right + expand &&
    py >= bounds.top - expand && py <= bounds.bottom + expand
  );
}

/**
 * Distance from the vehicle's front bumper to the stop line of an
 * intersection rect, travelling along `heading`. Positive = still before
 * the entry edge; negative = front has crossed it. The stop line sits
 * `marginPx` before the entry edge.
 */
export function distanceToStopLine(vehicle, rect, ts, marginPx = 10) {
  const b = rectPx(rect, ts);
  const hl = vehicle.halfLength ?? 21;
  const hi = vehicle.headingIndex ?? 0;
  switch (hi) {
    case 1: return b.left - marginPx - (vehicle.x + hl); // eastbound
    case 3: return (vehicle.x - hl) - (b.right + marginPx); // westbound
    case 2: return b.top - marginPx - (vehicle.y + hl); // southbound
    default: return (vehicle.y - hl) - (b.bottom + marginPx); // northbound (0)
  }
}

/** Is the vehicle's path (perpendicular coordinate) aligned with the rect? */
export function pathAlignedWithRect(vehicle, rect, ts, expandPx = 48) {
  const b = rectPx(rect, ts);
  const hi = vehicle.headingIndex ?? 0;
  if (hi === 1 || hi === 3) {
    return vehicle.y >= b.top - expandPx && vehicle.y <= b.bottom + expandPx;
  }
  return vehicle.x >= b.left - expandPx && vehicle.x <= b.right + expandPx;
}

/** Stop-line point (px) where a vehicle of `heading` should wait. */
export function stopLinePoint(rect, heading, ts, marginPx = 10) {
  const b = rectPx(rect, ts);
  switch (heading) {
    case 1: return { x: b.left - marginPx, y: (b.top + b.bottom) / 2 };
    case 3: return { x: b.right + marginPx, y: (b.top + b.bottom) / 2 };
    case 2: return { x: (b.left + b.right) / 2, y: b.top - marginPx };
    default: return { x: (b.left + b.right) / 2, y: b.bottom + marginPx };
  }
}

/** Corner tile (px centre) where the signal head for an approach stands. */
export function signalHeadPoint(rect, heading, ts) {
  const b = rectPx(rect, ts);
  const o = ts * 0.85; // just outside the corner
  switch (heading) {
    case 1: return { x: b.left - o, y: b.top - o }; // eastbound: NW corner
    case 3: return { x: b.right + o, y: b.bottom + o }; // westbound: SE
    case 2: return { x: b.right + o, y: b.top - o }; // southbound: NE
    default: return { x: b.left - o, y: b.bottom + o }; // northbound: SW
  }
}
