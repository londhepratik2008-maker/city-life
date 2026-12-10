// Diagnose junction stops + U-turns at central junction, stationary camera, 60s.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TrafficManager } = await import(base + 'traffic/trafficManager.js');

const world = createWorld({ width: 208, height: 148 });
const ts = world.tileSize;
const camera = { x: (103 + 0.5) * ts, y: (65 + 0.5) * ts, width: 1280, height: 800, zoom: 1 };
const tm = new TrafficManager(world, null);
tm.maxVehicles = 26;

const wrapPi = (a) => { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; };
let samples = 0, stoppedSamples = 0, junctionStopped = 0, yieldStopped = 0;
let uturns = 0;
const lastHeading = new Map();
const examples = [];

for (let f = 0; f < 3600; f++) {
  tm.update(1 / 60, camera);
  if (f % 6 === 0) {
    for (const v of tm.vehicles) {
      // U-turn detection: heading flips to reverse of previous heading
      const prev = lastHeading.get(v.id);
      if (prev !== undefined && v.headingIndex === (prev + 2) % 4) uturns++;
      lastHeading.set(v.id, v.headingIndex);
      samples++;
      const tx = Math.floor(v.x / ts), ty = Math.floor(v.y / ts);
      const inJ = world.intersections.some((r) => tx >= r.x && tx < r.x + r.w && ty >= r.y && ty < r.y + r.h);
      if (v.speed < 3) {
        stoppedSamples++;
        if (inJ) {
          junctionStopped++;
          if (v._yieldTimer > 0) yieldStopped++;
          if (examples.length < 8 && f % 60 === 0) {
            // nearest other vehicle
            let nd = 1e9, no = null;
            for (const o of tm.vehicles) { if (o === v) continue; const d = Math.hypot(o.x - v.x, o.y - v.y); if (d < nd) { nd = d; no = o; } }
            examples.push(`f=${f} car${v.id} tile(${tx},${ty}) hd=${v.headingIndex} spd=${v.speed.toFixed(1)} yield=${(v._yieldTimer || 0).toFixed(2)} state=${v.state} nearest=${no ? `car${no.id} d=${nd.toFixed(0)} hd=${no.headingIndex} spd=${no.speed.toFixed(0)}` : 'none'}`);
          }
        }
      }
    }
  }
}
console.log('vehicles end:', tm.vehicles.length, 'speeds:', JSON.stringify(tm.vehicles.map((v) => Math.round(v.speed))));
console.log(`samples=${samples} stopped=${stoppedSamples} (${samples ? ((stoppedSamples / samples) * 100).toFixed(1) : 0}%) junctionStopped=${junctionStopped} ofWhichYield=${yieldStopped}`);
console.log('U-turn heading flips observed:', uturns);
for (const e of examples) console.log(' ', e);
