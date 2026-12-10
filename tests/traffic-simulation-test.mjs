// Phase 3 test: traffic lights, stop lines, queues, IDM following,
// driver profiles, recovery, and full-simulation compliance.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TileType } = await import(base + 'world/tileTypes.js');
const { TrafficSimulation } = await import(base + 'traffic/TrafficSimulation.js');
const { TrafficLightManager } = await import(base + 'traffic/TrafficLightManager.js');
const { IntersectionManager } = await import(base + 'traffic/IntersectionManager.js');
const { CarFollowingModel, DRIVER_PROFILES, pickDriverProfile } = await import(base + 'traffic/CarFollowingModel.js');
const { TrafficRecoveryManager } = await import(base + 'traffic/TrafficRecoveryManager.js');
const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');
const { TrafficManager } = await import(base + 'traffic/trafficManager.js');
const { VehiclePopulationManager } = await import(base + 'traffic/VehiclePopulationManager.js');
const { GROUND_TYPES } = await import(base + 'traffic/vehicleCatalog.js');
const { distanceToStopLine, stopLinePoint, HEADING_VEC } = await import(base + 'traffic/LaneFollowing.js');
const { HEADING_ANGLES } = await import(base + 'traffic/trafficVehicle.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const ts = world.tileSize;
const SPORT = GROUND_TYPES.sport_red;
const SEDAN = GROUND_TYPES.sedan_silver;

function stepSim(sim, vehicles, dt, player = null) {
  sim.update(dt, vehicles, { player });
  for (const v of vehicles) {
    const cap = sim.capFor(v);
    v.update(dt, world, cap >= 0 ? cap : -1);
  }
}

/** Place a vehicle `dist` px (bumper) before the stop line of `heading`'s approach. */
function placeApproach(controller, heading, dist, speed, type = SEDAN) {
  const pt = stopLinePoint(controller.rect, heading, ts, 10);
  const f = HEADING_VEC[heading];
  const hl = type.dims.hl;
  const v = new TrafficVehicle(world, {
    x: pt.x - f.x * (dist + hl),
    y: pt.y - f.y * (dist + hl),
    angle: HEADING_ANGLES[heading],
    headingIndex: heading,
    speed,
    maxSpeed: type.maxSpeed,
    targetSpeed: speed,
    type,
  });
  return v;
}

function findTimeForState(lights, controller, heading, wanted, from = 0) {
  for (let t = from; t < from + lights.cycle * 2; t += 0.25) {
    if (lights.stateForHeading(controller, heading, t) === wanted) return t;
  }
  return 0;
}

/* ---- 1. Signal cycle behaviour ---- */
{
  const lights = new TrafficLightManager(world);
  check('signalized controllers exist', lights.count >= 5, `count=${lights.count}`);
  const c = lights.controllers[0];
  let conflict = false;
  let nsGreenTime = 0;
  let ewGreenTime = 0;
  for (let t = 0; t < lights.cycle * 2; t += 0.25) {
    const ns = lights.stateForHeading(c, 2, t);
    const ew = lights.stateForHeading(c, 1, t);
    if (ns === 'green' && ew !== 'red') conflict = true;
    if (ew === 'green' && ns !== 'red') conflict = true;
    if (ns === 'green') nsGreenTime += 0.25;
    if (ew === 'green') ewGreenTime += 0.25;
  }
  check('conflicting directions never green together', !conflict);
  check('NS green total ≈ 22s per cycle', Math.abs(nsGreenTime / 2 - 22) < 0.3, `${nsGreenTime / 2}`);
  check('EW green total ≈ 22s per cycle', Math.abs(ewGreenTime / 2 - 22) < 0.3, `${ewGreenTime / 2}`);
  const tRed = findTimeForState(lights, c, 2, 'red');
  check('red found for southbound', lights.stateForHeading(c, 2, tRed) === 'red');
  check('timeUntilGreen finite', lights.timeUntilGreen(c, 2, tRed) >= 0);
}

/* pick a 4-way signalized controller for approach tests */
const lightsProbe = new TrafficLightManager(world);
const CTRL = lightsProbe.controllers.find((c) => c.rect.sides?.top && c.rect.sides?.bottom && c.rect.sides?.left && c.rect.sides?.right)
  || lightsProbe.controllers[0];
console.log(`using controller rect=(${CTRL.rect.x},${CTRL.rect.y},${CTRL.rect.w}x${CTRL.rect.h}) sides=${JSON.stringify(CTRL.rect.sides)}`);

/* ---- 2. Red light stop + green proceed ---- */
{
  const sim = new TrafficSimulation(world);
  const heading = 2; // southbound
  const tRed = findTimeForState(sim.lights, CTRL, heading, 'red');
  // prefer a red with a decent stretch ahead
  let t0 = tRed;
  for (let t = tRed; t < tRed + 30; t += 0.5) {
    if (sim.lights.stateForHeading(CTRL, heading, t) === 'red' && sim.lights.stateForHeading(CTRL, heading, t + 5) === 'red') { t0 = t; break; }
  }
  sim.simTime = t0;
  const v = placeApproach(CTRL, heading, 220, 90);
  sim.attachAI(v);
  let minDist = Infinity;
  let stopped = false;
  for (let i = 0; i < 60 * 7; i++) {
    stepSim(sim, [v], 1 / 60);
    const d = distanceToStopLine(v, CTRL.rect, ts, 10);
    minDist = Math.min(minDist, d);
    if (Math.abs(v.speed) < 3 && d > -12) stopped = true;
  }
  check('red: vehicle stops before stop line', stopped, `speed=${v.speed.toFixed(1)}`);
  check('red: bumper never enters junction', minDist > -12, `minDist=${minDist.toFixed(1)}`);
  check('red: no signal violation', sim.stats.violations === 0, `violations=${sim.stats.violations}`);
  // Advance to green and drive through.
  sim.simTime += sim.lights.timeUntilGreen(CTRL, heading, sim.simTime) + 0.3;
  let entered = false;
  for (let i = 0; i < 60 * 10 && !entered; i++) {
    stepSim(sim, [v], 1 / 60);
    entered = distanceToStopLine(v, CTRL.rect, ts, 10) < -30;
  }
  check('green: vehicle proceeds into junction', entered);
  check('green: still no violation', sim.stats.violations === 0);
}

/* ---- 3. Yellow: stop when comfortable, proceed when too close ---- */
{
  // Comfortable stop: far away at moderate speed.
  const sim1 = new TrafficSimulation(world);
  const heading = 2;
  const tY = findTimeForState(sim1.lights, CTRL, heading, 'yellow');
  sim1.simTime = tY;
  const v1 = placeApproach(CTRL, heading, 170, 60);
  sim1.attachAI(v1);
  let min1 = Infinity;
  for (let i = 0; i < 60 * 5; i++) {
    stepSim(sim1, [v1], 1 / 60);
    min1 = Math.min(min1, distanceToStopLine(v1, CTRL.rect, ts, 10));
    if (sim1.simTime > tY + 30) break;
  }
  check('yellow (far): vehicle stops', Math.abs(v1.speed) < 6 || min1 > -12, `speed=${v1.speed.toFixed(1)} minDist=${min1.toFixed(1)}`);
  check('yellow (far): no violation', sim1.stats.violations === 0);

  // Too close to stop comfortably: proceed through.
  const sim2 = new TrafficSimulation(world);
  sim2.simTime = findTimeForState(sim2.lights, CTRL, heading, 'yellow');
  const v2 = placeApproach(CTRL, heading, 16, 95);
  sim2.attachAI(v2);
  let crossed = false;
  for (let i = 0; i < 60 * 6 && !crossed; i++) {
    stepSim(sim2, [v2], 1 / 60);
    crossed = distanceToStopLine(v2, CTRL.rect, ts, 10) < -30;
  }
  check('yellow (too close): vehicle proceeds', crossed);
  check('yellow (too close): no violation counted', sim2.stats.violations === 0, `violations=${sim2.stats.violations}`);
}

/* ---- 4. Queue at red, discharge on green ---- */
{
  const sim = new TrafficSimulation(world);
  const heading = 2;
  let t0 = findTimeForState(sim.lights, CTRL, heading, 'red');
  for (let t = t0; t < t0 + 30; t += 0.5) {
    if (sim.lights.stateForHeading(CTRL, heading, t) === 'red' && sim.lights.stateForHeading(CTRL, heading, t + 6) === 'red') { t0 = t; break; }
  }
  sim.simTime = t0;
  const vs = [40, 115, 190, 265].map((d) => placeApproach(CTRL, heading, d, 25));
  // Deterministic profiles here: the queue mechanics under test should not
  // depend on the random profile lottery (follower overshoot at extreme
  // profile pairings is separately bounded by the manager's separation).
  vs.forEach((v) => sim.attachAI(v, { name: 'normal', ...DRIVER_PROFILES.normal }));
  const crossed = new Set();
  let minPair = Infinity;
  const run = (secs) => {
    for (let i = 0; i < secs * 60; i++) {
      stepSim(sim, vs, 1 / 60);
      for (let a = 0; a < vs.length; a++) {
        if (distanceToStopLine(vs[a], CTRL.rect, ts, 10) < -30) crossed.add(vs[a]);
        for (let b = a + 1; b < vs.length; b++) {
          minPair = Math.min(minPair, Math.hypot(vs[a].x - vs[b].x, vs[a].y - vs[b].y));
        }
      }
    }
  };
  run(10);
  const q = sim.queues.debug();
  console.log(`   queue blue: ${JSON.stringify(q)} speeds=${vs.map((v) => Math.round(v.speed)).join(',')}`);
  check('queue formed at red', q.totalQueued >= 3, `queued=${q.totalQueued}`);
  check('queue: no overlaps', minPair > 38, `minPair=${minPair.toFixed(1)}`);
  sim.simTime += sim.lights.timeUntilGreen(CTRL, heading, sim.simTime) + 0.3;
  run(14);
  check('queue discharges on green (all crossed)', crossed.size === 4, `crossed=${crossed.size}/4`);
  check('queue: no violations', sim.stats.violations === 0, `violations=${sim.stats.violations}`);
  check('queue: no overlaps during discharge', minPair > 38, `minPair=${minPair.toFixed(1)}`);
}

/* ---- 5. Driver profiles ---- */
{
  const mk = () => new TrafficVehicle(world, { x: 100 * ts, y: 100 * ts, type: SPORT, speed: 50 });
  const calm = new CarFollowingModel(DRIVER_PROFILES.calm).desiredSpeed(mk());
  const fast = new CarFollowingModel(DRIVER_PROFILES.fast).desiredSpeed(mk());
  check('profiles: calm slower than fast', calm < fast, `${calm.toFixed(0)} < ${fast.toFixed(0)}`);
  check('profiles: cautious reacts slower than impatient', DRIVER_PROFILES.cautious.reactionDelay > DRIVER_PROFILES.impatient.reactionDelay);
  check('profiles: impatient gap smaller than cautious', DRIVER_PROFILES.impatient.minGap < DRIVER_PROFILES.cautious.minGap);
  let valid = true;
  for (let i = 0; i < 200; i++) {
    const p = pickDriverProfile();
    if (!DRIVER_PROFILES[p.name]) valid = false;
  }
  check('profiles: picker returns valid profiles', valid);
  const m = new CarFollowingModel(DRIVER_PROFILES.normal);
  const capFree = m.followCap({ speed: 50, desiredSpeed: 100, gap: Infinity, leaderSpeed: -1, accel: 200, dt: 0.1 });
  const capFollow = m.followCap({ speed: 90, desiredSpeed: 100, gap: 12, leaderSpeed: 30, accel: 200, dt: 0.1 });
  check('IDM: free road cap = desired speed', Math.abs(capFree - 100) < 0.01, `${capFree}`);
  check('IDM: close fast leader forces braking cap', capFollow < 90, `${capFollow.toFixed(1)}`);
  const capStopFar = m.stopSpeed(300, 90);
  const capStopNear = m.stopSpeed(10, 90);
  check('stop profile: cap decreases near line', capStopNear < capStopFar, `${capStopNear.toFixed(0)} < ${capStopFar.toFixed(0)}`);
}

/* ---- 6. Recovery: stuck vehicle reroutes/reverses, never teleports ---- */
{
  const rec = new TrafficRecoveryManager(world);
  // Mid-block southbound vehicle on a vertical road tile.
  let placed = null;
  outer: for (let ty = 20; ty < 170; ty++) {
    for (let tx = 10; tx < world.width - 10; tx++) {
      if (world.tileAt(tx, ty) === TileType.ROAD && world.tileAt(tx, ty + 2) === TileType.ROAD && world.tileAt(tx, ty - 2) === TileType.ROAD) {
        placed = { tx, ty };
        break outer;
      }
    }
  }
  const v = new TrafficVehicle(world, {
    x: (placed.tx + 0.5) * ts, y: (placed.ty + 0.5) * ts,
    angle: Math.PI, headingIndex: 2, speed: 0, type: SEDAN,
  });
  const x0 = v.x;
  const y0 = v.y;
  const h0 = v.headingIndex;
  for (let i = 0; i < 40; i++) rec.update(0.5, [v], () => false);
  check('recovery: stuck vehicle acted on', rec.stats.recoveries > 0, JSON.stringify(rec.stats));
  check('recovery: never teleports', v.x === x0 && v.y === y0);
  check('recovery: heading changed (reroute/reverse)', v.headingIndex !== h0 || rec.stats.reroutes + rec.stats.reverses > 0, `heading ${h0}->${v.headingIndex}`);
  // Legitimately stopped (e.g. at red) must never trigger recovery.
  const rec2 = new TrafficRecoveryManager(world);
  for (let i = 0; i < 40; i++) rec2.update(0.5, [v], () => true);
  check('recovery: legitimate stops untouched', rec2.stats.recoveries === 0);
}

/* ---- 7. Integration: TrafficManager downtown, signals obeyed ---- */
{
  const population = new VehiclePopulationManager();
  const tm = new TrafficManager(world, null, { population });
  const player = { x: (52 + 0.5) * ts, y: (70 + 0.5) * ts, angle: 0, speed: 0, forwardX: 0, forwardY: -1 };
  const camera = { x: player.x, y: player.y, width: 1280, height: 720, zoom: 1 };
  let nan = 0;
  let onRoad = 0;
  let samples = 0;
  let turnSum = 0;
  for (let i = 0; i < 60 * 90; i++) {
    tm.update(1 / 60, camera, player);
    if (i % 20 === 0) {
      turnSum = tm.vehicles.reduce((acc, v) => acc + (v.turnCount || 0), 0);
      for (const v of tm.vehicles) {
        if (!Number.isFinite(v.x + v.y + v.speed)) nan++;
        samples++;
        if (world.tileAt(Math.floor(v.x / ts), Math.floor(v.y / ts)) === TileType.ROAD) onRoad++;
      }
    }
  }
  const sim = tm.getSimulationDebug();
  console.log(`   integration: ${JSON.stringify(sim)}`);
  console.log(`   vehicles=${tm.vehicles.length} profiles=${JSON.stringify(sim.profiles)}`);
  check('integration: zero red-light violations', sim.violations === 0, `violations=${sim.violations}`);
  check('integration: vehicles stop at reds', sim.stoppedAtRedFrames > 0, `frames=${sim.stoppedAtRedFrames}`);
  check('integration: on-road ratio', samples === 0 || onRoad / samples > 0.97, `${onRoad}/${samples}`);
  check('integration: no NaN', nan === 0);
  check('integration: turns happen smoothly (turnCount>0)', turnSum > 0, `turnSum=${turnSum}`);
  check('integration: driver profiles varied', Object.keys(sim.profiles).length >= 2, JSON.stringify(sim.profiles));
  // Player collision still works against a stopped queue vehicle.
  const target = tm.vehicles[0];
  if (target) {
    const fakePlayer = {
      x: target.x + 10, y: target.y, angle: 0, speed: 80,
      forwardX: 0, forwardY: -1,
      physics: { x: target.x + 10, y: target.y, speed: 80 },
    };
    const hits = tm.collidePlayer(fakePlayer);
    check('integration: player collision with traffic works', hits >= 1, `hits=${hits}`);
  }
}

console.log(failures === 0 ? '\nTRAFFIC SIMULATION TEST PASS' : `\nTRAFFIC SIMULATION FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
