// Headless Stage-1 traffic simulation test (read-only w.r.t. project files).
globalThis.document = {
  createElement: () => ({
    width: 0,
    height: 0,
    getContext: () => ({ fillStyle: '', fillRect() {} }),
  }),
};

const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TrafficManager } = await import(base + 'traffic/trafficManager.js');
const { TileType } = await import(base + 'world/tileTypes.js');

const world = createWorld({ width: 208, height: 148 });
console.log('world', world.width, 'x', world.height, 'roads', world.stats.roads,
  'intersections', world.stats.intersections, 'connected', world.connectivity.allRoadsConnected);

function runScenario(name, camTile) {
  const ts = world.tileSize;
  const camera = {
    x: (camTile.x + 0.5) * ts,
    y: (camTile.y + 0.5) * ts,
    width: 1280,
    height: 800,
    zoom: 1,
  };
  const tm = new TrafficManager(world, null);
  // Force a full fleet quickly so the test exercises real density sooner.
  tm.maxVehicles = 26;
  let frames = 0, onRoad = 0, solidCentre = 0, nan = 0, overlaps = 0, errors = 0;
  let laneSamples = 0, wrongLane = 0;
  let yawSum = 0;
  let footSamples = 0, footOffRoad = 0;
  let footAllSamples = 0, footAllOffRoad = 0;
  const lastAngle = new Map();
  const perId = new Map();
  let samples = 0;
  const wrapPi = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
  let maxVehicles = 0;
  const FRAMES = 3600; // 60 simulated seconds at 60fps
  for (let f = 0; f < FRAMES; f++) {
    try {
      tm.update(1 / 60, camera);
    } catch (e) {
      errors++;
      if (errors <= 2) console.log('  ERROR frame', f, e.message);
      break;
    }
    frames++;
    maxVehicles = Math.max(maxVehicles, tm.vehicles.length);
    // Sample metrics every 6 frames.
    if (f % 6 === 0) {
      for (const v of tm.vehicles) {
        samples++;
        if (lastAngle.has(v.id)) yawSum += Math.abs(wrapPi(v.angle - lastAngle.get(v.id)));
        lastAngle.set(v.id, v.angle);
        {
          let rec = perId.get(v.id);
          if (!rec) { rec = { yaw: 0, first: f, last: f, behind: 0, samples: 0, startX: v.x, startY: v.y }; perId.set(v.id, rec); }
          if (rec.samples > 0) rec.yaw += Math.abs(wrapPi(v.angle - (rec._pa ?? v.angle)));
          rec._pa = v.angle;
          rec.last = f; rec.samples++;
          const wp = v.debugWaypoint;
          if (wp) {
            const des = Math.atan2(wp.x - v.x, -(wp.y - v.y));
            if (Math.abs(wrapPi(des - v.angle)) > 2.8) rec.behind++;
          }
        }
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y) || !Number.isFinite(v.id)) nan++;
        const tx = Math.floor(v.x / ts), ty = Math.floor(v.y / ts);
        if (world.tileAt(tx, ty) === TileType.ROAD) onRoad++;
        // Wrong-lane check (straight driving only, outside junction rects):
        // N: eastmost lane tile of the row extent; S: westmost; E: southmost; W: northmost.
        {
          const inJunction = world.intersections.some((r) => tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h);
          const headingAngle = [0, Math.PI / 2, Math.PI, -Math.PI / 2][v.headingIndex];
          let d = Math.abs(wrapPi(v.angle - headingAngle));
          if (!inJunction && v.speed > 15 && d < 0.35 && world.tileAt(tx, ty) === TileType.ROAD) {
            laneSamples++;
            const isR = (x, y) => x >= 0 && y >= 0 && x < world.width && y < world.height && world.tileAt(x, y) === TileType.ROAD;
            let expected = null;
            if (v.headingIndex === 0 || v.headingIndex === 2) {
              let minX = tx, maxX = tx;
              while (isR(minX - 1, ty)) minX--;
              while (isR(maxX + 1, ty)) maxX++;
              expected = v.headingIndex === 0 ? maxX : minX;
              if (tx !== expected) wrongLane++;
            } else {
              let minY = ty, maxY = ty;
              while (isR(tx, minY - 1)) minY--;
              while (isR(tx, maxY + 1)) maxY++;
              expected = v.headingIndex === 1 ? maxY : minY;
              if (ty !== expected) wrongLane++;
            }
          }
        }
        if (world.isSolidAtPixel(v.x, v.y)) solidCentre++;
        // All-driving footprint check: any body corner off ROAD tiles.
        {
          const inJunction = world.intersections.some((r) => tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h);
          const headingAngle = [0, Math.PI / 2, Math.PI, -Math.PI / 2][v.headingIndex];
          const d = Math.abs(wrapPi(v.angle - headingAngle));
          footAllSamples++;
          const fx = Math.sin(v.angle), fy = -Math.cos(v.angle);
          const rx = Math.cos(v.angle), ry = Math.sin(v.angle);
          const hl = v.halfLength ?? 18;
          const hw = v.halfWidth ?? 11;
          const corners = [
            [v.x + fx * hl + rx * hw, v.y + fy * hl + ry * hw],
            [v.x + fx * hl - rx * hw, v.y + fy * hl - ry * hw],
            [v.x - fx * hl + rx * hw, v.y - fy * hl + ry * hw],
            [v.x - fx * hl - rx * hw, v.y - fy * hl - ry * hw],
          ];
          if (corners.some(([cx, cy]) => world.tileAt(Math.floor(cx / ts), Math.floor(cy / ts)) !== TileType.ROAD)) footAllOffRoad++;
          // Off-road footprint check (straight driving only, outside junction rects):
          if (!inJunction && v.speed > 15 && d < 0.35 && world.tileAt(tx, ty) === TileType.ROAD) {
            footSamples++;
            if (corners.some(([cx, cy]) => world.tileAt(Math.floor(cx / ts), Math.floor(cy / ts)) !== TileType.ROAD)) footOffRoad++;
          }
        }
      }
      const vs = tm.vehicles;
      for (let i = 0; i < vs.length; i++)
        for (let j = i + 1; j < vs.length; j++)
          if (Math.hypot(vs[i].x - vs[j].x, vs[i].y - vs[j].y) < 24) overlaps++;
    }
  }
  const pct = samples ? ((onRoad / samples) * 100).toFixed(1) : 'n/a';
  const turns = tm.vehicles.map((v) => v.turnCount || 0);
  const avgTurnsPerMin = turns.length
    ? (turns.reduce((a, b) => a + b, 0) / turns.length / (FRAMES / 3600)).toFixed(1)
    : 'n/a';
  console.log(`${name}: frames=${frames} maxVehicles=${maxVehicles} endVehicles=${tm.vehicles.length} ` +
    `onRoadCentre=${pct}% solidCentre=${solidCentre} nanSamples=${nan} overlapSamples=${overlaps} errors=${errors} ` +
    `avgTurnsPerVehiclePerMin=${avgTurnsPerMin} maxTurns=${turns.length ? Math.max(...turns) : 0} ` +
    `rotationsPerVehicleMin=${samples ? ((yawSum / (Math.PI * 2)) / (samples / 600)).toFixed(2) : 'n/a'} ` +
    `wrongLane=${laneSamples ? ((wrongLane / laneSamples) * 100).toFixed(1) + '%' : 'n/a'} (${wrongLane}/${laneSamples}) ` +
    `footOffRoad=${footSamples ? ((footOffRoad / footSamples) * 100).toFixed(1) + '%' : 'n/a'} (${footOffRoad}/${footSamples}) ` +
    `footAll=${footAllSamples ? ((footAllOffRoad / footAllSamples) * 100).toFixed(1) + '%' : 'n/a'} (${footAllOffRoad}/${footAllSamples})`);
  // Worst spinners: full rotations per minute of observed life.
  const worst = [...perId.entries()]
    .map(([id, r]) => {
      const lifeMin = Math.max(1, (r.last - r.first) * 6) / 3600;
      return { id, rotPerMin: (r.yaw / (Math.PI * 2)) / lifeMin, behindFrac: r.samples ? (r.behind / r.samples).toFixed(2) : 0, lifeSec: Math.round((r.last - r.first) / 60), turns: (tm.vehicles.find(v => v.id === id)?.turnCount ?? '?') };
    })
    .sort((a, b) => b.rotPerMin - a.rotPerMin)
    .slice(0, 3);
  console.log('  worst spinners:', JSON.stringify(worst));
  return { errors, solidCentre, nan };
}

let total = { errors: 0, solidCentre: 0, nan: 0 };
for (const [name, tile] of [
  ['spawn area', { x: 103, y: 50 }],
  ['NW ring corner', { x: 5, y: 8 }],
  ['NE ring corner', { x: 202, y: 8 }],
  ['SW ring corner', { x: 5, y: 119 }],
  ['SE ring corner', { x: 202, y: 119 }],
  ['central junction', { x: 103, y: 65 }],
  ['screenshot junction x180/y46', { x: 180, y: 46 }],
]) {
  const r = runScenario(name, tile);
  total.errors += r.errors;
  total.solidCentre += r.solidCentre;
  total.nan += r.nan;
}
console.log('TOTALS', JSON.stringify(total));
console.log(total.errors === 0 && total.solidCentre === 0 && total.nan === 0 ? 'SIMULATION PASS' : 'SIMULATION ISSUES FOUND');