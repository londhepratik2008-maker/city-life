import { RNG } from '../core/rng.js';
import { clamp } from '../core/math.js';
import { CONFIG } from '../core/config.js';
import { TileType, Zone, SOLID_TILES, isBuildableGround } from './tileTypes.js';
import {
  layoutFor,
  REF_WIDTH,
  REF_HEIGHT,
  DISTRICTS,
  zoneAtTile,
  locationAtTile,
} from './districts.js';
import { BUILDING_PALETTES, STYLE_BY_DISTRICT } from './buildingStyles.js';

/* ------------------------------------------------------------------------- */
/*  Roads                                                                    */
/* ------------------------------------------------------------------------- */

/**
 * Road network for a world of the given size. Positions are taken from the
 * reference 208×148 layout (scaled), but every length is derived from anchor
 * coords (ring edges, park edge) so junctions always meet exactly at any
 * size. Road widths stay 3 (main) / 2 (local) tiles at every size.
 */
function buildRoadSegments(width, height, L) {
  const X = (v) => Math.round((v * width) / REF_WIDTH);
  const Y = (v) => Math.round((v * height) / REF_HEIGHT);
  const eastX = L.eastRingX;
  const ringRight = eastX + 3; // exclusive
  const southY = L.beachStartY - 3; // waterfront road top row
  const spanH = southY + 3 - 7; // ring top (7) -> waterfront bottom
  const segments = [
    // City ring
    { x: 4, y: 7, w: ringRight - 4, h: 3, main: true }, // north
    { x: 4, y: 7, w: 3, h: spanH, main: true }, // west
    { x: eastX, y: 7, w: 3, h: spanH, main: true }, // east
    { x: 4, y: southY, w: ringRight - 4, h: 3, main: true }, // waterfront

    // Central crossroads
    { x: L.splitX, y: 7, w: 3, h: spanH, main: true },
    { x: 4, y: L.midY, w: ringRight - 4, h: 3, main: true },
  ];

  // Local streets: unified through-grid so every interior junction is a
  // full 4-way (plus) crossing. Verticals run ring-to-waterfront and
  // horizontals run ring-to-ring (the y28 street stops at the park's west
  // edge road, and the park-south verticals start at the park-south road —
  // the park superblock deliberately has no roads through it).
  for (const refX of [34, 66, 86, 120, 142]) {
    segments.push({ x: X(refX), y: 10, w: 2, h: southY + 1 - 10 });
  }
  const parkSouthY = Y(46);
  for (const refX of [160, 180]) {
    segments.push({ x: X(refX), y: parkSouthY, w: 2, h: southY + 1 - parkSouthY });
  }
  segments.push({ x: 4, y: Y(28), w: L.park.x - 4, h: 2 });
  for (const refY of [46, 84, 102]) {
    segments.push({ x: 4, y: Y(refY), w: ringRight - 4, h: 2 });
  }
  return segments;
}

const ZONE_KEYS = {
  [Zone.DOWNTOWN]: 'downtown',
  [Zone.RESIDENTIAL]: 'residential',
  [Zone.INDUSTRIAL]: 'industrial',
  [Zone.ENTERTAINMENT]: 'entertainment',
};

const DISTRICT_GROUND = {
  downtown: TileType.PLAZA,
  residential: TileType.GRASS,
  industrial: TileType.DIRT,
  entertainment: TileType.PLAZA,
};

const PARTITION_OPTIONS = {
  downtown: { minW: 7, minH: 6, maxW: 13, maxH: 12, splitChance: 0.36 },
  residential: { minW: 3, minH: 3, maxW: 6, maxH: 5, splitChance: 0.92 },
  industrial: { minW: 7, minH: 5, maxW: 16, maxH: 11, splitChance: 0.28 },
  entertainment: { minW: 4, minH: 3, maxW: 8, maxH: 7, splitChance: 0.66 },
};

const PARK_TREES = ['#4e7f3d', '#5d9448', '#739f50'];

/* ------------------------------------------------------------------------- */
/*  Generator                                                                */
/* ------------------------------------------------------------------------- */

export function generateCity({ width, height, seed = CONFIG.seed } = {}) {
  width = width || CONFIG.world.width;
  height = height || CONFIG.world.height;
  const rng = new RNG(seed);
  const size = width * height;

  // Layout scaled from the reference 208×148 design (see districts.js).
  const L = layoutFor(width, height);
  const SX = width / REF_WIDTH;
  const SY = height / REF_HEIGHT;
  const X = (v) => Math.round(v * SX);
  const Y = (v) => Math.round(v * SY);
  const beachStartY = L.beachStartY;
  const park = L.park;
  const eastX = L.eastRingX;
  const southRoadY = beachStartY - 3; // waterfront road top row
  const roadSegments = buildRoadSegments(width, height, L);

  const terrain = new Uint8Array(size).fill(TileType.GRASS);
  const zone = new Uint8Array(size);
  const variant = new Uint8Array(size);
  const blocked = new Uint8Array(size);

  const buildings = [];
  const props = [];
  const policeStations = [];
  const parkingLots = [];
  const fields = [];
  const plazaAreas = [];
  const intersections = [];
  const shoreline = new Int16Array(width);
  const propTiles = new Set();
  const occupiedTreeTiles = new Set();

  const index = (x, y) => y * width + x;
  const inBounds = (x, y) => x >= 0 && y >= 0 && x < width && y < height;
  const get = (x, y) => (inBounds(x, y) ? terrain[index(x, y)] : TileType.WATER);
  const isRoad = (x, y) => get(x, y) === TileType.ROAD;
  const isBlocking = (x, y) =>
    !inBounds(x, y) || blocked[index(x, y)] === 1 || SOLID_TILES.has(get(x, y));

  const setTile = (x, y, type, v = 0) => {
    if (!inBounds(x, y)) return;
    const i = index(x, y);
    terrain[i] = type;
    variant[i] = v;
  };

  const fillRect = (x, y, w, h, type, v = 0, onlyBuildable = false) => {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) {
        if (!inBounds(xx, yy)) continue;
        if (onlyBuildable && !isBuildableGround(terrain[index(xx, yy)])) continue;
        const i = index(xx, yy);
        terrain[i] = type;
        variant[i] = v;
      }
    }
  };

  /* ------------------------------------------------------------ zones --- */
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      zone[index(x, y)] = zoneAtTile(x, y, width, height);
      variant[index(x, y)] = rng.int(0, 15);
    }
  }

  // Industrial ground starts as hard-packed dirt instead of lawn.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = index(x, y);
      if (zone[i] === Zone.INDUSTRIAL) terrain[i] = TileType.DIRT;
    }
  }

  /* --------------------------------------------------------- shoreline --- */
  for (let x = 0; x < width; x++) {
    let shore = Math.round(
      Y(131) + Math.sin(x * 0.19) * 2.2 * SX + Math.sin(x * 0.057 + 1.2) * 2.1 * SX,
    );
    shore = clamp(shore, Y(126), Y(138));
    shoreline[x] = shore;

    for (let y = beachStartY; y < height; y++) {
      const i = index(x, y);
      if (y === beachStartY) {
        terrain[i] = TileType.SIDEWALK;
        variant[i] = 0;
      } else if (y <= beachStartY + 2) {
        terrain[i] = TileType.WOOD;
        // Odd variants run the boardwalk planks north-south.
        variant[i] = 1 + 2 * rng.int(0, 1);
      } else if (y < shore) {
        terrain[i] = TileType.SAND;
        const fromShore = shore - y;
        if (fromShore <= 1) {
          variant[i] = 100 + rng.int(0, 3); // wet sand at the waterline
        } else if (fromShore === 2) {
          variant[i] = 200 + rng.int(0, 3); // pebble line
        } else {
          variant[i] = rng.int(0, 7); // dry sand
        }
      } else {
        terrain[i] = TileType.WATER;
        const depth = y - shore;
        // 0 = shallows, 1 = mid, 2..3 = deep; drives the beach palette.
        variant[i] = depth <= 2 ? 0 : depth <= 5 ? 1 : depth <= 9 ? 2 : 3;
      }
    }
  }

  /* ------------------------------------------------------------- park --- */
  fillRect(park.x, park.y, park.w, park.h, TileType.GRASS);

  // Pond
  const pond = {
    cx: X(158),
    cy: Y(27),
    rx: Math.max(3, (X(163) - X(153)) / 2),
    ry: Math.max(3, (Y(32) - Y(22)) / 2),
  };
  for (let y = park.y; y < park.y + park.h; y++) {
    for (let x = park.x; x < park.x + park.w; x++) {
      const d =
        ((x + 0.5 - pond.cx) / pond.rx) ** 2 + ((y + 0.5 - pond.cy) / pond.ry) ** 2;
      if (d <= 1) {
        // Shallow at the rim, deep in the middle, for a readable pond edge.
        const depth = d < 0.3 ? 3 : d < 0.55 ? 2 : d < 0.8 ? 1 : 0;
        setTile(x, y, TileType.WATER, depth);
      } else if (d <= 1.55) {
        setTile(x, y, TileType.PARK_PATH, rng.int(0, 3));
      }
    }
  }

  // Main path loop
  const pathW = X(195) - X(150);
  const pathH = Y(39) - Y(14);
  fillRect(X(150), Y(14), pathW, 2, TileType.PARK_PATH); // top
  fillRect(X(150), Y(37), pathW, 2, TileType.PARK_PATH); // bottom
  fillRect(X(150), Y(14), 2, pathH, TileType.PARK_PATH); // left
  fillRect(X(193), Y(14), 2, pathH, TileType.PARK_PATH); // right
  fillRect(X(171), Y(14), 2, pathH, TileType.PARK_PATH); // central cross, vertical
  fillRect(X(150), Y(26), pathW, 2, TileType.PARK_PATH); // central cross, horizontal
  fillRect(X(171), Y(39), 2, Y(46) - Y(39), TileType.PARK_PATH); // south entrance (to y46 road)
  fillRect(X(145), Y(26), X(151) - X(145), 2, TileType.PARK_PATH); // west entrance

  // Fountain plaza (covers the middle of the cross paths)
  fillRect(X(166), Y(22), X(178) - X(166), Y(32) - Y(22), TileType.PLAZA, 0);
  for (let y = Y(25); y <= Y(28); y++) {
    for (let x = X(170); x <= X(173); x++) {
      blocked[index(x, y)] = 1;
    }
  }

  // Sports field
  const fieldRect = { x: X(181), y: Y(16), w: X(193) - X(181), h: Y(25) - Y(16) };
  fillRect(fieldRect.x, fieldRect.y, fieldRect.w, fieldRect.h, TileType.FIELD);
  fields.push({ ...fieldRect, type: 'soccer' });

  // Playground sandbox
  fillRect(X(153), Y(32), X(160) - X(153), Y(37) - Y(32), TileType.SAND);
  for (let y = Y(32); y < Y(37); y++) {
    for (let x = X(153); x < X(160); x++) {
      const i = index(x, y);
      if (terrain[i] === TileType.SAND) variant[i] = rng.int(0, 7);
    }
  }

  /* ------------------------------------------------------------ roads --- */
  for (const seg of roadSegments) {
    for (let y = seg.y; y < seg.y + seg.h; y++) {
      for (let x = seg.x; x < seg.x + seg.w; x++) {
        setTile(x, y, TileType.ROAD, rng.int(0, 3));
      }
    }
  }

  // NOTE: no corner chamfer/overshoot tiles past the four ring L-corners.
  // Road tiles end strictly at the outer boundary of each intersecting
  // road, so the sidewalk forms a clean square L-corner (below) and turn
  // waypoints (RoadGraph nodes, intersection rects — both derived from
  // these tiles) stay inside the 90° lanes instead of cutting the corner.

  /* --------------------------------------------------------- sidewalks --- */
  // Two-pass flush perimeter of the COMBINED road footprint:
  //  pass 1 — orthogonal road neighbour only. (The old 8-neighbour test also
  //           converted diagonal-only tiles, a stepped overhang at T caps /
  //           convex corners instead of a continuous straight road edge.
  //           Concave inner-corner tiles at a T qualify here: road on two
  //           orthogonal sides, so pavement wraps the corner flush.)
  //  pass 2 — square corner fill: a diagonal-only tile that sits in the
  //           notch of a convex road corner (road diagonally, sidewalk on
  //           both bridging orthogonal sides) completes the frame, so the
  //           outer sidewalk is a clean continuous 90° L at ring corners
  //           instead of a grass nick. Grass fills everything outside.
  {
    const sidewalkEligible = (x, y) => {
      const type = terrain[index(x, y)];
      return !(
        type === TileType.ROAD ||
        type === TileType.WATER ||
        type === TileType.SAND ||
        type === TileType.WOOD ||
        type === TileType.PARK_PATH ||
        type === TileType.FIELD ||
        type === TileType.SIDEWALK ||
        type === TileType.PLAZA ||
        type === TileType.BUILDING
      );
    };
    const sidewalkMark = new Uint8Array(size);
    // Pass 1: orthogonal perimeter.
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        if (!sidewalkEligible(x, y)) continue;
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          if (isRoad(x + dx, y + dy)) {
            sidewalkMark[index(x, y)] = 1;
            break;
          }
        }
      }
    }
    // Pass 2: convex-corner fills, from the pass-1 marks only (no chaining
    // along diagonals, or the old stepped overhang would creep back).
    const pass1 = sidewalkMark.slice();
    const bridged = (x, y) => isRoad(x, y) || pass1[index(x, y)] === 1;
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = index(x, y);
        if (pass1[i] || !sidewalkEligible(x, y)) continue;
        for (const [dx, dy] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
          if (
            isRoad(x + dx, y + dy) &&
            bridged(x + dx, y) &&
            bridged(x, y + dy)
          ) {
            sidewalkMark[i] = 1;
            break;
          }
        }
      }
    }
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        const i = index(x, y);
        if (!sidewalkMark[i]) continue;
        terrain[i] = TileType.SIDEWALK;
        variant[i] = rng.int(0, 1);
      }
    }
  }

  /* ------------------------------------------------------ intersections --- */
  const runLength = (x, y, dx, dy) => {
    let n = 0;
    let cx = x + dx;
    let cy = y + dy;
    while (isRoad(cx, cy)) {
      n++;
      cx += dx;
      cy += dy;
    }
    return n;
  };

  const candidate = new Uint8Array(size);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (!isRoad(x, y)) continue;
      const horizontal = 1 + runLength(x, y, -1, 0) + runLength(x, y, 1, 0);
      const vertical = 1 + runLength(x, y, 0, -1) + runLength(x, y, 0, 1);
      if (horizontal >= 5 && vertical >= 5) candidate[index(x, y)] = 1;
    }
  }

  const seen = new Uint8Array(size);
  const queue = [];
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const start = index(x, y);
      if (!candidate[start] || seen[start]) continue;
      queue.length = 0;
      queue.push([x, y]);
      seen[start] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;
      while (queue.length) {
        const [cx, cy] = queue.pop();
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (!inBounds(nx, ny)) continue;
            const ni = index(nx, ny);
            if (candidate[ni] && !seen[ni]) {
              seen[ni] = 1;
              queue.push([nx, ny]);
            }
          }
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (w >= 2 && h >= 2 && count >= 4) {
        const cx = minX + Math.floor(w / 2);
        const cy = minY + Math.floor(h / 2);
        intersections.push({
          x: minX,
          y: minY,
          w,
          h,
          sides: {
            top: isRoad(cx, minY - 1),
            bottom: isRoad(cx, maxY + 1),
            left: isRoad(minX - 1, cy),
            right: isRoad(maxX + 1, cy),
          },
        });
      }
    }
  }

  /* -------------------------------------------------------- find blocks --- */
  const visited = new Uint8Array(size);
  const blocks = [];
  const isBlockGround = (i) =>
    terrain[i] === TileType.GRASS || terrain[i] === TileType.DIRT;

  for (let y = 8; y < southRoadY; y++) {
    for (let x = 10; x < eastX; x++) {
      const start = index(x, y);
      if (visited[start] || !isBlockGround(start)) continue;
      queue.length = 0;
      queue.push([x, y]);
      visited[start] = 1;
      let minX = x;
      let maxX = x;
      let minY = y;
      let maxY = y;
      let count = 0;
      while (queue.length) {
        const [cx, cy] = queue.pop();
        count++;
        if (cx < minX) minX = cx;
        if (cx > maxX) maxX = cx;
        if (cy < minY) minY = cy;
        if (cy > maxY) maxY = cy;
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!dx && !dy) continue;
            const nx = cx + dx;
            const ny = cy + dy;
            if (!inBounds(nx, ny)) continue;
            const ni = index(nx, ny);
            if (!visited[ni] && isBlockGround(ni)) {
              visited[ni] = 1;
              queue.push([nx, ny]);
            }
          }
        }
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      if (count < 20 || w > Math.round(70 * SX) || h > Math.round(60 * SY)) continue;
      if (minX <= 7 || minY <= 7 || maxX >= eastX || maxY >= southRoadY) continue;
      const cz = zoneAtTile(
        minX + Math.floor(w / 2),
        minY + Math.floor(h / 2),
        width,
        height,
      );
      const district = ZONE_KEYS[cz];
      if (!district) continue;
      blocks.push({ x: minX, y: minY, w, h, count, district });
    }
  }
  blocks.sort((a, b) => a.y - b.y || a.x - b.x);

  /* ------------------------------------------------------- prop helpers --- */
  const propKey = (tx, ty) => `${tx},${ty}`;

  function addProp(
    tx,
    ty,
    type,
    {
      variant: propVariant = 0,
      scale = 1,
      rotation = 0,
      anchor = 'base',
      flat = false,
      label = null,
      block = false,
      seed: propSeed = rng.int(1, 999999),
    } = {},
  ) {
    if (!inBounds(tx, ty)) return null;
    const key = propKey(tx, ty);
    if (propTiles.has(key)) return null;
    propTiles.add(key);
    if (block) blocked[index(tx, ty)] = 1;
    const prop = {
      type,
      x: (tx + 0.5) * 32,
      y: anchor === 'center' ? (ty + 0.5) * 32 : (ty + 0.96) * 32,
      tx,
      ty,
      variant: propVariant,
      scale,
      rotation,
      anchor,
      flat,
      label,
      seed: propSeed,
    };
    props.push(prop);
    return prop;
  }

  const tileUsableForProp = (tx, ty) =>
    inBounds(tx, ty) &&
    !propTiles.has(propKey(tx, ty)) &&
    terrain[index(tx, ty)] !== TileType.WATER &&
    terrain[index(tx, ty)] !== TileType.BUILDING &&
    !blocked[index(tx, ty)];

  function findPropSpot(block, types, attempts = 30) {
    for (let i = 0; i < attempts; i++) {
      const tx = rng.int(block.x, block.x + block.w - 1);
      const ty = rng.int(block.y, block.y + block.h - 1);
      if (!tileUsableForProp(tx, ty)) continue;
      if (types.includes(terrain[index(tx, ty)])) return { tx, ty };
    }
    return null;
  }

  function addTreeInBlock(block, tier = 'mixed') {
    const spot = findPropSpot(block, [TileType.GRASS, TileType.DIRT]);
    if (!spot) return;
    let variant;
    if (tier === 'small') variant = rng.int(16, 31);
    else if (tier === 'medium') variant = rng.int(8, 23);
    else variant = rng.int(0, 31);
    const scale = 0.72 + rng.next() * 0.5;
    addProp(spot.tx, spot.ty, 'tree', {
      variant,
      scale,
      anchor: 'base',
    });
  }

  /* ------------------------------------------------------- parking lots --- */
  function createParkingLot(block, district) {
    fillRect(block.x, block.y, block.w, block.h, TileType.PARKING, 0, true);
    const lot = {
      x: block.x,
      y: block.y,
      w: block.w,
      h: block.h,
      district,
      seed: rng.int(1, 999999),
      orientation: block.w >= block.h ? 'horizontal' : 'vertical',
    };
    parkingLots.push(lot);

    // Parked cars in neat rows.
    const horizontal = lot.orientation === 'horizontal';
    const step = 2; // tiles between stalls
    if (horizontal) {
      const rows = block.h >= 9 ? [block.y + 1.2, block.y + block.h - 2.2] : [block.y + block.h / 2];
      for (let x = block.x + 1; x < block.x + block.w - 1; x += step) {
        for (const row of rows) {
          if (!rng.chance(0.5)) continue;
          const ty = Math.round(row);
          if (!inBounds(x, ty)) continue;
          addProp(x, ty, 'parkedCar', {
            variant: rng.int(0, 4),
            rotation: row < block.y + block.h / 2 ? Math.PI : 0,
            anchor: 'center',
          });
        }
      }
    } else {
      const cols = block.w >= 9 ? [block.x + 1.2, block.x + block.w - 2.2] : [block.x + block.w / 2];
      for (let y = block.y + 1; y < block.y + block.h - 1; y += step) {
        for (const col of cols) {
          if (!rng.chance(0.5)) continue;
          const tx = Math.round(col);
          if (!inBounds(tx, y)) continue;
          addProp(tx, y, 'parkedCar', {
            variant: rng.int(0, 4),
            rotation: col < block.x + block.w / 2 ? Math.PI / 2 : -Math.PI / 2,
            anchor: 'center',
          });
        }
      }
    }

    // Corner lighting.
    addProp(block.x, block.y, 'lamp', { variant: 2 });
    addProp(block.x + block.w - 1, block.y + block.h - 1, 'lamp', { variant: 2 });
    addProp(block.x + block.w - 1, block.y, 'hydrant', { variant: 0 });
  }

  /* ---------------------------------------------------------- partitioning */
  function partitionBlock(block, options) {
    const leaves = [{ x: block.x, y: block.y, w: block.w, h: block.h }];
    let guard = 0;
    while (guard++ < 80) {
      let didSplit = false;
      for (let i = 0; i < leaves.length; i++) {
        const r = leaves[i];
        const canVertical = r.w >= options.minW * 2 + 1;
        const canHorizontal = r.h >= options.minH * 2 + 1;
        const tooWide = r.w > options.maxW;
        const tooTall = r.h > options.maxH;
        const willing = tooWide || tooTall || rng.chance(options.splitChance);
        if (!willing || (!canVertical && !canHorizontal)) continue;

        const vertical = canVertical && (!canHorizontal || r.w >= r.h);
        const t = 0.38 + rng.next() * 0.24;
        if (vertical) {
          const cut = Math.max(options.minW, Math.min(r.w - options.minW, Math.round(r.w * t)));
          leaves.splice(
            i,
            1,
            { x: r.x, y: r.y, w: cut, h: r.h },
            { x: r.x + cut, y: r.y, w: r.w - cut, h: r.h },
          );
        } else {
          const cut = Math.max(options.minH, Math.min(r.h - options.minH, Math.round(r.h * t)));
          leaves.splice(
            i,
            1,
            { x: r.x, y: r.y, w: r.w, h: cut },
            { x: r.x, y: r.y + cut, w: r.w, h: r.h - cut },
          );
        }
        didSplit = true;
        break;
      }
      if (!didSplit) break;
    }
    return leaves;
  }

  function canPlaceBuilding(rect) {
    if (rect.x < 1 || rect.y < 1 || rect.x + rect.w >= width - 1 || rect.y + rect.h >= height - 1) {
      return false;
    }
    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        const i = index(x, y);
        if (!isBuildableGround(terrain[i]) || blocked[i]) return false;
      }
    }
    return true;
  }

  function createBuilding(leaf, district) {
    let inset;
    if (district === 'residential') {
      // Small lots become compact townhouses; roomy lots get a front garden.
      const roomy = leaf.w >= 5 && leaf.h >= 5;
      inset = roomy && rng.chance(0.6) ? 1 : 0;
    } else if (district === 'downtown') inset = rng.chance(0.4) ? 2 : 1;
    else inset = 1;

    let rect = {
      x: leaf.x + inset,
      y: leaf.y + inset,
      w: leaf.w - inset * 2,
      h: leaf.h - inset * 2,
    };

    if (district === 'residential') {
      // Trim a little more on one axis only when there is room to spare.
      const trimX = rect.w >= 5 && rng.chance(0.3) ? 1 : 0;
      const trimY = rect.h >= 5 && rng.chance(0.3) ? 1 : 0;
      rect = {
        x: rect.x + trimX,
        y: rect.y + trimY,
        w: rect.w - trimX,
        h: rect.h - trimY,
      };
    }

    if (rect.w < 3 || rect.h < 3) return;
    if (!canPlaceBuilding(rect)) return;
    if (district === 'residential' && rng.chance(0.08)) return; // vacant garden lot

    const style = rng.pick(STYLE_BY_DISTRICT[district]);
    const palettes = BUILDING_PALETTES[style];
    const paletteIndex = rng.int(0, palettes.length - 1);
    const palette = palettes[paletteIndex];

    let roofType = 'flat';
    if (style === 'house') roofType = rng.pick(['gable', 'gable', 'hip']);
    else if (style === 'warehouse') roofType = rng.chance(0.3) ? 'sawtooth' : 'flat';
    else if (style === 'factory') roofType = rng.chance(0.5) ? 'sawtooth' : 'flat';

    let sign = null;
    if (palette.signs.length && rng.chance(style === 'shop' || style === 'venue' ? 0.82 : 0.5)) {
      sign = rng.pick(palette.signs);
    }

    const building = {
      x: rect.x,
      y: rect.y,
      w: rect.w,
      h: rect.h,
      district,
      style,
      paletteIndex,
      roofType,
      town: palette.name,
      sign,
      height: style === 'house' ? 1 : rng.int(2, 5),
      seed: rng.int(1, 999999),
    };

    for (let y = rect.y; y < rect.y + rect.h; y++) {
      for (let x = rect.x; x < rect.x + rect.w; x++) {
        setTile(x, y, TileType.BUILDING, 0);
      }
    }
    buildings.push(building);
  }

  /* ----------------------------------------------------- block generation */
  for (const block of blocks) {
    const district = block.district;
    const ground = DISTRICT_GROUND[district];

    // Ground the lot in the local material.
    for (let y = block.y; y < block.y + block.h; y++) {
      for (let x = block.x; x < block.x + block.w; x++) {
        const i = index(x, y);
        if (!isBuildableGround(terrain[i])) continue;
        let target = ground;
        if (district === 'downtown' && rng.chance(0.13)) target = TileType.GRASS;
        if (district === 'entertainment' && rng.chance(0.12)) target = TileType.GRASS;
        if (district === 'industrial' && rng.chance(0.18)) target = TileType.PLAZA;
        terrain[i] = target;
        variant[i] = rng.int(0, 7);
      }
    }

    // Some blocks become parking or open plazas instead of buildings.
    const parkingChance =
      district === 'industrial' ? 0.26 : district === 'downtown' ? 0.17 : district === 'entertainment' ? 0.12 : 0;
    if (parkingChance && rng.chance(parkingChance) && block.w >= 8 && block.h >= 7) {
      createParkingLot(block, district);
      continue;
    }

    if (district === 'entertainment' && rng.chance(0.14) && block.w >= 9 && block.h >= 8) {
      // Public plaza with a fountain, market stalls and seating.
      fillRect(block.x, block.y, block.w, block.h, TileType.PLAZA, 0, true);
      const cx = block.x + Math.floor(block.w / 2);
      const cy = block.y + Math.floor(block.h / 2);
      for (let y = cy - 1; y <= cy + 1; y++) {
        for (let x = cx - 1; x <= cx + 1; x++) blocked[index(x, y)] = 1;
      }
      plazaAreas.push({ x: block.x, y: block.y, w: block.w, h: block.h });
      addProp(cx, cy, 'fountain', { anchor: 'center', variant: 0 });
      for (let i = 0; i < 4; i++) {
        const spot = findPropSpot(block, [TileType.PLAZA]);
        if (spot) {
          addProp(spot.tx, spot.ty, rng.chance(0.5) ? 'parasol' : 'marketStall', {
            variant: rng.int(0, 3),
            scale: 0.9 + rng.next() * 0.2,
            anchor: rng.chance(0.5) ? 'center' : 'base',
          });
        }
      }
      for (let i = 0; i < 3; i++) {
        const spot = findPropSpot(block, [TileType.PLAZA]);
        if (spot) addProp(spot.tx, spot.ty, 'bench', { rotation: rng.chance(0.5) ? 0 : Math.PI });
      }
      continue;
    }

    const leaves = partitionBlock(block, PARTITION_OPTIONS[district]);
    for (const leaf of leaves) createBuilding(leaf, district);

    // District-specific block dressing.
    if (district === 'residential') {
      for (let i = 0; i < rng.int(1, 3); i++) addTreeInBlock(block, 'mixed');
      for (let i = 0; i < rng.int(1, 2); i++) {
        const spot = findPropSpot(block, [TileType.GRASS]);
        if (spot) addProp(spot.tx, spot.ty, 'bench', { rotation: rng.chance(0.5) ? 0 : Math.PI });
      }
    } else if (district === 'downtown') {
      for (let i = 0; i < rng.int(1, 3); i++) {
        const spot = findPropSpot(block, [TileType.PLAZA, TileType.GRASS]);
        if (spot) {
          addProp(spot.tx, spot.ty, 'planter', {
            variant: rng.int(0, 2),
            anchor: 'base',
          });
        }
      }
      for (let i = 0; i < rng.int(0, 2); i++) {
        const spot = findPropSpot(block, [TileType.PLAZA]);
        if (spot) addProp(spot.tx, spot.ty, 'bench', { rotation: rng.chance(0.5) ? 0 : Math.PI });
      }
    } else if (district === 'industrial') {
      for (let i = 0; i < rng.int(2, 5); i++) {
        const spot = findPropSpot(block, [TileType.DIRT, TileType.PLAZA]);
        if (!spot) continue;
        const roll = rng.next();
        if (roll < 0.45) {
          addProp(spot.tx, spot.ty, 'container', {
            variant: rng.int(0, 5),
            anchor: 'base',
            block: true,
          });
        } else if (roll < 0.75) {
          addProp(spot.tx, spot.ty, 'crate', { variant: rng.int(0, 2), anchor: 'base' });
        } else {
          addProp(spot.tx, spot.ty, 'barrel', { variant: rng.int(0, 2), anchor: 'base' });
        }
      }
      const truckSpot = findPropSpot(block, [TileType.DIRT, TileType.PLAZA]);
      if (truckSpot) {
        addProp(truckSpot.tx, truckSpot.ty, 'truck', {
          variant: 0,
          rotation: rng.pick([0, Math.PI, -Math.PI / 2, Math.PI / 2]),
          anchor: 'center',
        });
      }
    } else if (district === 'entertainment') {
      for (let i = 0; i < rng.int(1, 3); i++) {
        const spot = findPropSpot(block, [TileType.PLAZA, TileType.GRASS]);
        if (spot) {
          addProp(spot.tx, spot.ty, rng.chance(0.6) ? 'parasol' : 'marketStall', {
            variant: rng.int(0, 3),
            anchor: rng.chance(0.4) ? 'center' : 'base',
            scale: 0.9 + rng.next() * 0.2,
          });
        }
      }
      for (let i = 0; i < 2; i++) {
        const spot = findPropSpot(block, [TileType.PLAZA]);
        if (spot) addProp(spot.tx, spot.ty, 'planter', { variant: rng.int(0, 2) });
      }
    }
  }

  /* ------------------------------------------------------- street props --- */
  const placedStreetLampTiles = new Set();

  function tryStreetProp(tx, ty, type, options = {}) {
    if (!inBounds(tx, ty)) return false;
    if (!tileUsableForProp(tx, ty)) return false;
    const t = terrain[index(tx, ty)];
    if (
      t !== TileType.SIDEWALK &&
      t !== TileType.PLAZA &&
      t !== TileType.GRASS &&
      t !== TileType.PARK_PATH
    ) {
      return false;
    }
    addProp(tx, ty, type, options);
    return true;
  }

  function decorateRoad(seg) {
    const horizontal = seg.w >= seg.h;
    const step = seg.main ? 11 : 14;
    if (horizontal) {
      for (let x = seg.x + 4; x < seg.x + seg.w - 2; x += step) {
        const phase = Math.floor((x - seg.x) / step) % 2;
        const ty = phase === 0 ? seg.y - 1 : seg.y + seg.h;
        if (tryStreetProp(x, ty, 'lamp', { variant: seg.main ? 0 : 2 })) {
          placedStreetLampTiles.add(propKey(x, ty));
        }
        if (phase === 0 && seg.main) {
          tryStreetProp(x + 5, seg.y + seg.h, 'tree', {
            variant: rng.int(20, 31),
            scale: 0.75,
          });
        }
      }
    } else {
      for (let y = seg.y + 4; y < seg.y + seg.h - 2; y += step) {
        const phase = Math.floor((y - seg.y) / step) % 2;
        const tx = phase === 0 ? seg.x - 1 : seg.x + seg.w;
        if (tryStreetProp(tx, y, 'lamp', { variant: seg.main ? 0 : 2 })) {
          placedStreetLampTiles.add(propKey(tx, y));
        }
        if (phase === 0 && seg.main) {
          tryStreetProp(seg.x + seg.w, y + 5, 'tree', {
            variant: rng.int(20, 31),
            scale: 0.75,
          });
        }
      }
    }
  }

  for (const seg of roadSegments) decorateRoad(seg);

  // A few extra street trees in the residential district.
  for (let y = 12; y < L.midY - 4; y += 7) {
    for (let x = L.splitX + 4; x < eastX; x += 11) {
      const z = zoneAtTile(x, y, width, height);
      if (z !== Zone.RESIDENTIAL || rng.chance(0.55)) continue;
      tryStreetProp(x, y, 'tree', { variant: rng.int(16, 27), scale: 0.65 + rng.next() * 0.2 });
    }
  }

  // Traffic signals are functional, not decorative props: signalized
  // intersections (those overlapping a main road segment) get dynamic
  // signal heads drawn by the renderer, driven by TrafficLightManager.
  // No static trafficLight props are placed any more.

  // Hydrants and benches near some corners.
  for (let i = 0; i < 16; i++) {
    const inter = rng.pick(intersections);
    if (!inter) break;
    const tx = inter.x - 1;
    const ty = inter.y + inter.h;
    if (rng.chance(0.5)) {
      tryStreetProp(tx, ty, 'hydrant', { variant: 0 });
    } else {
      tryStreetProp(tx, ty, 'bench', { rotation: 0 });
    }
  }

  // Bus stops along main roads.
  const busStopSpots = [
    [X(101), Y(40)],
    [X(105), Y(74)],
    [X(80), Y(63)],
    [X(131), Y(63)],
  ];
  for (const [bx, by] of busStopSpots) {
    if (tryStreetProp(bx, by, 'busStop', { rotation: 0 })) continue;
    const spot = findSidewalkNear(bx, by, 3);
    if (spot) addProp(spot.x, spot.y, 'busStop', { rotation: 0 });
  }

  function findSidewalkNear(cx, cy, radius = 4) {
    for (let r = 0; r <= radius; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = cx + dx;
          const ty = cy + dy;
          if (!inBounds(tx, ty)) continue;
          const t = terrain[index(tx, ty)];
          if (
            (t === TileType.SIDEWALK || t === TileType.PLAZA) &&
            !propTiles.has(propKey(tx, ty))
          ) {
            return { x: tx, y: ty };
          }
        }
      }
    }
    return null;
  }

  /* ---------------------------------------------------------- park props --- */
  // Trees
  const parkAreaScale = SX * SY;
  let parkTrees = 0;
  const parkTreeCap = Math.round(78 * parkAreaScale);
  for (let attempts = 0; attempts < Math.round(420 * parkAreaScale) && parkTrees < parkTreeCap; attempts++) {
    const tx = rng.int(park.x + 2, park.x + park.w - 3);
    const ty = rng.int(park.y + 2, park.y + park.h - 3);
    const i = index(tx, ty);
    if (terrain[i] !== TileType.GRASS || propTiles.has(propKey(tx, ty))) continue;
    // Keep entrances and the fountain area open.
    if (tx >= X(165) && tx <= X(178) && ty >= Y(21) && ty <= Y(32)) continue;
    if (tx >= X(180) && tx <= X(193) && ty >= Y(15) && ty <= Y(25)) continue;
    const variant = rng.int(0, 31);
    const scale = 0.85 + rng.next() * 0.6;
    addProp(tx, ty, 'tree', { variant, scale, anchor: 'base' });
    occupiedTreeTiles.add(propKey(tx, ty));
    parkTrees++;
  }

  // Shrubs along paths and around the pond
  for (let i = 0; i < Math.round(34 * parkAreaScale); i++) {
    const spot = findPropSpot(park, [TileType.GRASS]);
    if (!spot) continue;
    addProp(spot.tx, spot.ty, 'tree', {
      variant: rng.int(24, 31),
      scale: 0.45 + rng.next() * 0.25,
      anchor: 'base',
    });
  }

  // Fountain
  addProp(X(171), Y(27), 'fountain', { anchor: 'center', variant: 0 });
  // Piers/lily pads on the pond
  for (let i = 0; i < 6; i++) {
    const tx = rng.int(X(154), X(163));
    const ty = rng.int(Y(24), Y(30));
    if (terrain[index(tx, ty)] !== TileType.WATER) continue;
    addProp(tx, ty, 'lily', { anchor: 'center', variant: rng.int(0, 2), flat: true });
  }
  for (let i = 0; i < 9; i++) {
    const spot = findPropSpot(park, [TileType.GRASS, TileType.PARK_PATH]);
    if (spot) addProp(spot.tx, spot.ty, 'rock', { anchor: 'base', variant: rng.int(0, 2) });
  }

  // Benches + lamps along the loop paths.
  const benchSpots = [
    [152, 15], [166, 14], [189, 15], [194, 30], [189, 38], [165, 38],
    [151, 34], [151, 20], [174, 15], [174, 38],
  ].map(([tx, ty]) => [X(tx), Y(ty)]);
  for (const [tx, ty] of benchSpots) {
    if (tryStreetProp(tx, ty, 'bench', { rotation: tx % 2 === 0 ? 0 : Math.PI })) continue;
    const spot = findSidewalkNear(tx, ty, 2);
    if (spot) addProp(spot.x, spot.y, 'bench', { rotation: 0 });
  }
  for (let x = X(152); x <= X(192); x += 10) {
    tryStreetProp(x, Y(13), 'lamp', { variant: 3 });
    tryStreetProp(x, Y(39), 'lamp', { variant: 3 });
  }
  for (let y = Y(16); y <= Y(36); y += 9) {
    tryStreetProp(X(149), y, 'lamp', { variant: 3 });
    tryStreetProp(X(195), y, 'lamp', { variant: 3 });
  }

  // Playground pieces
  for (const [tx, ty, type] of [
    [154, 34, 'swings'],
    [157, 33, 'slide'],
    [155, 36, 'sandbox'],
  ]) {
    const px = X(tx);
    const py = Y(ty);
    if (inBounds(px, py)) {
      addProp(px, py, type, { anchor: 'base', variant: 0 });
    }
  }

  // Park sign at the main entrance.
  addProp(X(170), Y(42), 'sign', { anchor: 'base', label: 'GREENHAVEN PARK', variant: 1 });

  /* --------------------------------------------------------- beach props --- */
  const pierX = X(61);
  const pierW = Math.max(4, Math.round(4 * SX));
  const nearPier = (x) => x >= pierX - 1 && x <= pierX + pierW + 3;
  let palmCount = 0;
  const palmCap = Math.round(38 * SX);
  for (let x = 11; x < width - 10 && palmCount < palmCap; ) {
    const shore = shoreline[x];
    const ty = rng.int(beachStartY + 3, Math.max(beachStartY + 3, shore - 2));
    const i = index(x, ty);
    if (
      terrain[i] === TileType.SAND &&
      !nearPier(x) &&
      !propTiles.has(propKey(x, ty))
    ) {
      addProp(x, ty, 'palm', {
        variant: rng.int(0, 1),
        scale: 0.74 + rng.next() * 0.35,
        anchor: 'base',
      });
      palmCount++;
    }
    x += rng.int(7, 13);
  }

  // Palms along the waterfront promenade.
  for (let x = 16; x < width - 12; x += 19) {
    const ty = beachStartY + 1;
    if (!propTiles.has(propKey(x, ty))) {
      addProp(x, ty, 'palm', {
        variant: rng.int(0, 1),
        scale: 0.82 + rng.next() * 0.3,
        anchor: 'base',
      });
    }
  }

  // Beach umbrellas and towels.
  for (let i = 0; i < Math.round(30 * SX); i++) {
    const x = rng.int(12, width - 12);
    const shore = shoreline[x];
    const y = rng.int(beachStartY + 4, Math.max(beachStartY + 4, shore - 3));
    if (terrain[index(x, y)] !== TileType.SAND) continue;
    if (propTiles.has(propKey(x, y))) continue;
    if (nearPier(x)) continue;
    addProp(x, y, 'parasol', {
      variant: rng.int(0, 4),
      anchor: 'center',
      scale: 0.9 + rng.next() * 0.25,
    });
    const tx = clamp(x + rng.int(-1, 1), 8, width - 8);
    const ty = clamp(y + rng.int(1, 2), beachStartY + 3, shore - 1);
    if (terrain[index(tx, ty)] === TileType.SAND && !propTiles.has(propKey(tx, ty))) {
      addProp(tx, ty, 'towel', {
        variant: rng.int(0, 4),
        anchor: 'center',
        rotation: rng.chance(0.5) ? 0 : Math.PI / 2,
        flat: true,
      });
    }
  }

  // Lifeguard towers
  for (const x of [31, 86, 140, 190].map(X)) {
    const ty = shoreline[x] - 2;
    if (terrain[index(x, ty)] === TileType.SAND && !propTiles.has(propKey(x, ty))) {
      addProp(x, ty, 'lifeguard', { anchor: 'base', variant: 0 });
    }
  }

  // Pier
  for (let x = pierX; x < pierX + pierW; x++) {
    for (let y = beachStartY + 3; y <= height - 7; y++) {
      // Even variants lay planks across the pier's walking direction.
      setTile(x, y, TileType.WOOD, 2 * rng.int(0, 1));
    }
  }
  for (let y = beachStartY + 6; y <= height - 8; y += 6) {
    addProp(pierX, y, 'lamp', { variant: 3, rotation: 0 });
    addProp(pierX + pierW - 1, y, 'lamp', { variant: 3, rotation: Math.PI });
  }
  addProp(pierX + 1, height - 9, 'bench', { rotation: 0 });
  addProp(pierX + 2, height - 9, 'bench', { rotation: 0 });
  addProp(pierX + 2, beachStartY + 3, 'sign', { anchor: 'base', label: 'SUNSET PIER', variant: 1 });

  // Boats floating near the pier / shore.
  const boatSpots = [
    [52, 135], [73, 133], [97, 139], [124, 136], [152, 140], [181, 134], [44, 143],
  ].map(([bx, by]) => [X(bx), Y(by)]);
  for (const [bx, by] of boatSpots) {
    if (terrain[index(bx, by)] !== TileType.WATER) continue;
    addProp(bx, by, 'boat', {
      anchor: 'center',
      rotation: rng.pick([0, Math.PI / 2, Math.PI, -Math.PI / 2]),
      scale: 1,
    });
  }

  // Boardwalk furniture.
  for (let x = 20; x < width - 15; x += 24) {
    if (!propTiles.has(propKey(x, beachStartY + 1))) {
      addProp(x, beachStartY + 1, 'bench', { rotation: 0 });
    }
    if (!propTiles.has(propKey(x + 9, beachStartY + 1))) {
      addProp(x + 9, beachStartY + 1, 'lamp', { variant: 3, anchor: 'base' });
    }
  }

  // Beach entrance sign.
  addProp(X(15), beachStartY + 1, 'sign', { anchor: 'base', label: 'SUNSET BEACH', variant: 2 });

  /* ------------------------------------------------------- district signs --- */
  const districtSigns = [
    { x: 99, y: 60, label: 'DOWNTOWN', variant: 0, rotation: 0 },
    { x: 107, y: 60, label: 'RESIDENTIAL', variant: 1, rotation: 0 },
    { x: 99, y: 70, label: 'INDUSTRIAL', variant: 2, rotation: Math.PI },
    { x: 107, y: 70, label: 'ENTERTAINMENT', variant: 3, rotation: Math.PI },
    { x: 99, y: 116, label: 'DOCKYARDS', variant: 2, rotation: 0 },
    { x: 107, y: 116, label: 'SUNSET STRIP', variant: 3, rotation: 0 },
  ].map((s) => ({ ...s, x: X(s.x), y: Y(s.y) }));
  for (const s of districtSigns) {
    if (tryStreetProp(s.x, s.y, 'billboard', {
      anchor: 'base',
      label: s.label,
      variant: s.variant,
      rotation: s.rotation,
      scale: 0.9,
    })) {
      continue;
    }
    const spot = findSidewalkNear(s.x, s.y, 3);
    if (spot) {
      addProp(spot.x, spot.y, 'billboard', {
        anchor: 'base',
        label: s.label,
        variant: s.variant,
        rotation: s.rotation,
        scale: 0.9,
      });
    }
  }

  /* ------------------------------------------------------ police stations --- */
  // One station sign per district (Phase 5 spawn anchors for response
  // vehicles). Positions are reference-layout tiles, scaled like roads.
  for (const [sx, sy] of [[98, 40], [108, 40], [60, 84], [130, 84]]) {
    const tx = X(sx);
    const ty = Y(sy);
    // Anchors must sit within 2 tiles of a road (response vehicles spawn
    // there). Guaranteed explicitly instead of relying on the reference
    // tile / nearest sidewalk luck, which drifted when the sidewalk pass
    // changed its RNG consumption.
    const nearRoad2 = (x, y) => {
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (isRoad(x + dx, y + dy)) return true;
        }
      }
      return false;
    };
    let placed = null;
    if (nearRoad2(tx, ty) && tryStreetProp(tx, ty, 'sign', { anchor: 'base', label: 'POLICE', variant: 2, scale: 1.15 })) {
      placed = { x: tx, y: ty };
    } else {
      placed = findSidewalkNear(tx, ty, 8);
    }
    if (placed && !nearRoad2(placed.x, placed.y)) {
      // Nearest true sidewalk tile (road-adjacent by the perimeter rule).
      let found = null;
      for (let r = 0; r <= 12 && !found; r++) {
        for (let dy = -r; dy <= r && !found; dy++) {
          for (let dx = -r; dx <= r; dx++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const px = tx + dx, py = ty + dy;
            if (!inBounds(px, py)) continue;
            if (terrain[index(px, py)] === TileType.SIDEWALK && !propTiles.has(propKey(px, py))) {
              found = { x: px, y: py };
              break;
            }
          }
        }
      }
      if (found) placed = found;
    }
    if (placed) {
      if (!props.some((p) => p.type === 'sign' && p.label === 'POLICE' && p.tx === placed.x && p.ty === placed.y)) {
        addProp(placed.x, placed.y, 'sign', { anchor: 'base', label: 'POLICE', variant: 2, scale: 1.15 });
      }
      policeStations.push({ x: (placed.x + 0.5) * 32, y: (placed.y + 0.5) * 32 });
    }
  }

  /* ----------------------------------------------------------- map edge --- */
  // Tree line / windbreak around the land edges so the world feels framed.
  for (let x = 0; x < width; x++) {
    for (const y of [1, 2, 3]) {
      if (rng.chance(0.5)) continue;
      if (y === 3 && x > 6 && x < eastX) continue;
      if (terrain[index(x, y)] !== TileType.GRASS) continue;
      if (propTiles.has(propKey(x, y))) continue;
      addProp(x, y, 'tree', {
        variant: rng.int(0, 15),
        scale: 0.95 + rng.next() * 0.3,
        anchor: 'base',
      });
    }
  }
  for (let y = 8; y < beachStartY + 1; y += 1) {
    for (const x of [0, 1, 2, width - 3, width - 2, width - 1]) {
      if (terrain[index(x, y)] !== TileType.GRASS) continue;
      if (rng.chance(0.65)) continue;
      if (propTiles.has(propKey(x, y))) continue;
      addProp(x, y, 'tree', {
        variant: rng.int(0, 15),
        scale: 0.95 + rng.next() * 0.3,
        anchor: 'base',
      });
    }
  }

  /* ------------------------------------------------------------- spawn --- */
  // Middle of the central vertical road, just south of the first local street.
  let spawnTX = L.splitX + 1;
  let spawnTY = Y(50);
  if (!isRoad(spawnTX, spawnTY)) {
    outer: for (let r = 0; r < 20; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (isRoad(spawnTX + dx, spawnTY + dy)) {
            spawnTX += dx;
            spawnTY += dy;
            break outer;
          }
        }
      }
    }
  }
  const spawn = {
    x: (spawnTX + 0.5) * 32,
    y: (spawnTY + 0.5) * 32,
    angle: CONFIG.player.spawnAngle,
  };

  /* ------------------------------------------------------- connectivity --- */
  const roadVisited = new Uint8Array(size);
  const roadQueue = [[spawnTX, spawnTY]];
  roadVisited[index(spawnTX, spawnTY)] = 1;
  let reachableRoad = 0;
  let totalRoad = 0;
  for (let i = 0; i < size; i++) if (terrain[i] === TileType.ROAD) totalRoad++;
  while (roadQueue.length) {
    const [cx, cy] = roadQueue.pop();
    reachableRoad++;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!inBounds(nx, ny)) continue;
      const ni = index(nx, ny);
      if (terrain[ni] === TileType.ROAD && !roadVisited[ni]) {
        roadVisited[ni] = 1;
        roadQueue.push([nx, ny]);
      }
    }
  }

  const districtReach = {};
  for (const [key, def] of [
    ['downtown', Zone.DOWNTOWN],
    ['residential', Zone.RESIDENTIAL],
    ['industrial', Zone.INDUSTRIAL],
    ['entertainment', Zone.ENTERTAINMENT],
  ]) {
    let total = 0;
    let reachable = 0;
    for (let i = 0; i < size; i++) {
      if (terrain[i] !== TileType.ROAD || zone[i] !== def) continue;
      total++;
      if (roadVisited[i]) reachable++;
    }
    districtReach[key] = { total, reachable, connected: total > 0 && reachable > 0 };
  }

  const connectivity = {
    totalRoad,
    reachableRoad,
    allRoadsConnected: totalRoad === reachableRoad,
    districts: districtReach,
  };

  /* ------------------------------------------------------------ minimap --- */
  const minimap = document.createElement('canvas');
  minimap.width = width;
  minimap.height = height;
  const mctx = minimap.getContext('2d');
  const minimapPalette = {
    [TileType.GRASS]: '#4d7a40',
    [TileType.SAND]: '#c9b078',
    [TileType.WATER]: '#2e6b9e',
    [TileType.ROAD]: '#484d55',
    [TileType.SIDEWALK]: '#8f8c81',
    [TileType.PLAZA]: '#74776f',
    [TileType.DIRT]: '#7b5b3c',
    [TileType.WOOD]: '#6b4a30',
    [TileType.PARK_PATH]: '#9a8561',
    [TileType.PARKING]: '#5b6066',
    [TileType.BUILDING]: '#b7a98d',
    [TileType.FIELD]: '#3e6a33',
  };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      mctx.fillStyle = minimapPalette[terrain[index(x, y)]] || '#222';
      mctx.fillRect(x, y, 1, 1);
    }
  }
  for (const b of buildings) {
    const palettes = BUILDING_PALETTES[b.style];
    const palette = palettes[b.paletteIndex];
    mctx.fillStyle = palette.roof;
    mctx.fillRect(b.x, b.y, b.w, b.h);
  }
  // Police station anchors (also drawn into the menu map overviews).
  mctx.fillStyle = '#7cc4ff';
  for (const s of policeStations) {
    mctx.fillRect(Math.round(s.x / 32) - 1, Math.round(s.y / 32) - 1, 3, 3);
  }

  /* ----------------------------------------------------------- accessors --- */
  const world = {
    width,
    height,
    tileSize: 32,
    beachStartY,
    layout: L,
    terrain,
    zone,
    variant,
    blocked,
    buildings,
    props,
    parkingLots,
    fields,
    plazaAreas,
    intersections,
    roadSegments,
    policeStations,
    shoreline,
    spawn,
    connectivity,
    minimap,
    seed,

    tileAt(x, y) {
      return inBounds(x, y) ? terrain[index(x, y)] : TileType.WATER;
    },

    zoneAt(x, y) {
      return inBounds(x, y) ? zone[index(x, y)] : Zone.NONE;
    },

    isSolidTile(x, y) {
      if (!inBounds(x, y)) return true;
      const i = index(x, y);
      return blocked[i] === 1 || SOLID_TILES.has(terrain[i]);
    },

    isSolidAtPixel(px, py) {
      return this.isSolidTile(Math.floor(px / 32), Math.floor(py / 32));
    },

    isRoadAtPixel(px, py) {
      return this.tileAt(Math.floor(px / 32), Math.floor(py / 32)) === TileType.ROAD;
    },

    locationAtPixel(px, py) {
      return locationAtTile(
        Math.floor(px / 32),
        Math.floor(py / 32),
        width,
        height,
      );
    },

    isWalkablePixel(px, py) {
      return !this.isSolidAtPixel(px, py);
    },

    stats: {
      buildings: buildings.length,
      props: props.length,
      roads: totalRoad,
      intersections: intersections.length,
      parkingLots: parkingLots.length,
      trees: props.filter((p) => p.type === 'tree').length,
      palms: props.filter((p) => p.type === 'palm').length,
      spawnTile: { x: spawnTX, y: spawnTY },
    },
  };

  return world;
}
