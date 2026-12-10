// Headless startup test: world gen + traffic manager for 600 frames.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TrafficManager } = await import(base + 'traffic/trafficManager.js');
const { TileType } = await import(base + 'world/tileTypes.js');

const world = createWorld({ width: 208, height: 148 });
console.log('world ok:', world.width, 'x', world.height, 'roads', world.stats.roads, 'connected', world.connectivity.allRoadsConnected);

const ts = world.tileSize;
const camera = { x: (103 + 0.5) * ts, y: (50 + 0.5) * ts, width: 1280, height: 800, zoom: 1 };
const tm = new TrafficManager(world, null);
tm.maxVehicles = 26;

const isR = (x, y) => x >= 0 && y >= 0 && x < world.width && y < world.height && world.tileAt(x, y) === TileType.ROAD;
let laneOk = 0, laneBad = 0, samples = 0, errors = 0;
const wrapPi = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };

for (let f = 0; f < 600; f++) {
  try { tm.update(1 / 60, camera); } catch (e) { errors++; console.log('ERROR f', f, e.stack); break; }
  if (f % 6 === 0) {
    for (const v of tm.vehicles) {
      samples++;
      const tx = Math.floor(v.x / ts), ty = Math.floor(v.y / ts);
      const inJ = world.intersections.some((r) => tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h);
      const d = Math.abs(wrapPi(v.angle - [0, Math.PI / 2, Math.PI, -Math.PI / 2][v.headingIndex]));
      if (inJ || v.speed < 15 || d >= 0.35 || !isR(tx, ty)) continue;
      // LHT expected: N=westmost, S=eastmost, E=northmost, W=southmost
      if (v.headingIndex === 0 || v.headingIndex === 2) {
        let minX = tx, maxX = tx;
        while (isR(minX - 1, ty)) minX--;
        while (isR(maxX + 1, ty)) maxX++;
        const exp = v.headingIndex === 0 ? minX : maxX;
        exp === tx ? laneOk++ : laneBad++;
      } else {
        let minY = ty, maxY = ty;
        while (isR(tx, minY - 1)) minY--;
        while (isR(tx, maxY + 1)) maxY++;
        const exp = v.headingIndex === 1 ? minY : maxY;
        exp === ty ? laneOk++ : laneBad++;
      }
    }
  }
}
console.log('vehicles end:', tm.vehicles.length, 'errors:', errors);
console.log('LHT lane samples ok/bad:', laneOk, '/', laneBad, laneOk + laneBad ? `(${((laneOk / (laneOk + laneBad)) * 100).toFixed(1)}% correct)` : '');
if (tm.vehicles.length) {
  const v = tm.vehicles[0];
  console.log('sample vehicle:', { x: Math.round(v.x), y: Math.round(v.y), speed: Math.round(v.speed), headingIndex: v.headingIndex, state: v.state });
}
console.log(errors === 0 && tm.vehicles.length > 0 ? 'STARTUP TEST PASS' : 'STARTUP TEST FAILED');
