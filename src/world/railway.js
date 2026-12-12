import { TileType } from './tileTypes.js';

/**
 * Classic Expansion surface railway — lays ONE east-west double-track
 * corridor across the generated city (post-generation, deterministic).
 *
 * Design constraints honoured:
 *  - The band is chosen to minimise disruption: fewest buildings removed,
 *    no water, no parking lots / plaza centres / spawn in the way.
 *  - North-south roads crossing the band KEEP their road tiles (variant 7 =
 *    level crossing in TileFactory), so the road graph, lane AI and race
 *    routes stay continuous — cars drive over the tracks.
 *  - Two tracks: north row eastbound, south row westbound (see railManager).
 *  - Stations get a platform row (PLAZA) on the south side; station points
 *    become locations via gameplay/locations.js (kind 'railStation').
 */

const STATION_NAMES = ['Westgate Station', 'Central Station', 'Harborview Station', 'Eastfield Station'];
const STATION_FRACS = [0.16, 0.4, 0.64, 0.88];
const PLATFORM_W = 8;

export function layRailway(city) {
  const { width: W, height: H, terrain, variant, blocked } = city;
  const idx = (x, y) => y * W + x;
  const inB = (x, y) => x >= 0 && y >= 0 && x < W && y < H;
  const tile = (x, y) => (inB(x, y) ? terrain[idx(x, y)] : TileType.WATER);

  const stationTx = STATION_FRACS.map((f) => Math.floor(W * f));
  const intersects = (b, y0, y1) => b.y < y1 && b.y + b.h > y0;
  const hitsPlatform = (b, rowTy) =>
    stationTx.some((cx) => b.x < cx + PLATFORM_W / 2 && b.x + b.w > cx - PLATFORM_W / 2 && intersects(b, rowTy + 2, rowTy + 3));

  function scoreRow(ty) {
    let water = 0;
    for (let x = 0; x < W; x++) {
      if (tile(x, ty) === TileType.WATER) water++;
      if (tile(x, ty + 1) === TileType.WATER) water++;
    }
    let score = water * 10000;
    for (const b of city.buildings) {
      if (intersects(b, ty, ty + 2) || hitsPlatform(b, ty)) score += 10;
    }
    for (const p of city.props) {
      if (p.ty === ty || p.ty === ty + 1 || p.ty === ty + 2) score += 0.2;
    }
    for (const lot of city.parkingLots || []) {
      if (intersects(lot, ty, ty + 2)) score += 400; // never evict a parking lot if avoidable
    }
    for (const s of city.policeStations || []) {
      const sy = Math.floor(s.y / 32);
      if (sy === ty || sy === ty + 1) score += 300;
    }
    if (city.spawn) {
      const sy = Math.floor(city.spawn.y / 32);
      if (sy >= ty && sy <= ty + 2) score += 10000; // never on the spawn row
    }
    return score;
  }

  let bestTy = -1;
  let bestScore = Infinity;
  const lo = Math.floor(H * 0.3);
  const hi = Math.floor(H * 0.65);
  for (let ty = lo; ty + 3 < hi; ty++) {
    const s = scoreRow(ty);
    if (s < bestScore) { bestScore = s; bestTy = ty; }
  }
  if (bestTy < 0) return null;
  const ty = bestTy;

  // --- clear buildings in the band / on platforms -------------------------
  const beforeCount = city.buildings.length;
  const kept = [];
  for (const b of city.buildings) {
    if (intersects(b, ty, ty + 2) || hitsPlatform(b, ty)) {
      for (let y = b.y; y < b.y + b.h; y++) {
        for (let x = b.x; x < b.x + b.w; x++) {
          if (!inB(x, y)) continue;
          const i = idx(x, y);
          if (terrain[i] === TileType.BUILDING) { terrain[i] = TileType.DIRT; variant[i] = 0; }
          blocked[i] = 0;
        }
      }
    } else {
      kept.push(b);
    }
  }
  city.buildings = kept;

  // --- clear props standing in the band -----------------------------------
  city.props = city.props.filter((p) => !(p.ty === ty || p.ty === ty + 1));

  // --- lay the tracks (keeping road crossings continuous) ------------------
  for (let x = 0; x < W; x++) {
    const crossing = tile(x, ty - 1) === TileType.ROAD && tile(x, ty + 2) === TileType.ROAD;
    for (const row of [ty, ty + 1]) {
      const i = idx(x, row);
      blocked[i] = 0;
      if (crossing) {
        terrain[i] = TileType.ROAD;
        variant[i] = 7; // TileFactory level-crossing sentinel
      } else {
        terrain[i] = TileType.RAIL;
        variant[i] = x % 2;
      }
    }
  }

  // --- trackside promenade: sidewalks orphaned by the conversion -----------
  // A sidewalk tile whose only orthogonal road neighbour was inside the
  // band would become a diagonal-only rim tile (world-gen integrity).
  // Restyle those to plaza promenade so the trackside stays walkable.
  const orthoRoadNow = (x, y) =>
    tile(x + 1, y) === TileType.ROAD || tile(x - 1, y) === TileType.ROAD
    || tile(x, y + 1) === TileType.ROAD || tile(x, y - 1) === TileType.ROAD;
  for (const y of [ty - 1, ty + 2]) {
    if (y < 0 || y >= H) continue;
    for (let x = 0; x < W; x++) {
      const i = idx(x, y);
      if (terrain[i] === TileType.SIDEWALK && !orthoRoadNow(x, y)) {
        terrain[i] = TileType.PLAZA;
        variant[i] = 0;
      }
    }
  }

  // --- station platforms (south side) --------------------------------------
  const stations = stationTx.map((cx, i) => {
    const x0 = Math.max(1, cx - PLATFORM_W / 2);
    for (let x = x0; x < x0 + PLATFORM_W && x < W - 1; x++) {
      const ii = idx(x, ty + 2);
      if (terrain[ii] !== TileType.ROAD) terrain[ii] = TileType.PLAZA;
      variant[ii] = 0;
      blocked[ii] = 0;
    }
    return {
      name: STATION_NAMES[i],
      tx: cx,
      ty: ty + 2,
      x: (cx + 0.5) * 32,
      y: (ty + 2.5) * 32,
    };
  });

  // --- nudge any police anchor that landed on the tracks -------------------
  for (const s of city.policeStations || []) {
    const sy = Math.floor(s.y / 32);
    if (sy === ty || sy === ty + 1) {
      const sx = Math.floor(s.x / 32);
      if (tile(sx, ty + 3) !== TileType.WATER && tile(sx, ty + 3) !== TileType.BUILDING) {
        s.y = (ty + 3.5) * 32;
      }
    }
  }

  const rail = {
    rowTy: ty,
    eastY: (ty + 0.5) * 32,   // eastbound track centre (px)
    westY: (ty + 1.5) * 32,   // westbound track centre (px)
    stations,
    lengthPx: W * 32,
    removedBuildings: beforeCount - kept.length,
  };
  city.rail = rail;
  if (city.stats) city.stats.buildings = kept.length;

  // --- repaint the minimap base so the line shows in the HUD overview ------
  try {
    const mc = city.minimap;
    const mctx = mc && mc.getContext && mc.getContext('2d');
    if (mctx) {
      mctx.fillStyle = '#7a756a';
      mctx.fillRect(0, ty, W, 2);
      mctx.fillStyle = '#c9cdd2';
      mctx.fillRect(0, ty, W, 1);
      mctx.fillRect(0, ty + 1, W, 1);
      mctx.fillStyle = '#ffd23c';
      for (const st of stations) mctx.fillRect(st.tx - 1, ty + 2, 3, 1);
    }
  } catch { /* minimap repaint is cosmetic */ }

  return rail;
}
