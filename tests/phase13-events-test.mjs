// Phase 13: random events & world activities — selection constraints
// (district/hour/weather/progression/busy), cooldowns + recent window,
// and lifecycle of reach/assist/race/congestion/breakdown/special
// events against fake services (no DOM, no rendering).
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { designateLocations } = await import(base + 'gameplay/locations.js');
const { WorldActivityManager, EventType } = await import(base + 'gameplay/randomEvents.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const world = createWorld({});
designateLocations(world);
const spawn = world.spawn;

function fakeServices(overridesFn = null) {
  const calls = { congestionReleased: 0, fixed: 0, released: 0, despawned: 0, weather: [] };
  const svc = {
    startRace: () => ({ ok: true, total: 20 }),
    spawnCongestion: () => ({ cars: [{ id: 901 }, { id: 902 }], farPoint: { x: spawn.x + 800, y: spawn.y } }),
    releaseCongestion: () => { calls.congestionReleased++; },
    breakdown: () => ({ vehicle: { x: spawn.x + 200, y: spawn.y, damage: 88 } }),
    fixBreakdown: () => { calls.fixed++; },
    releaseBreakdown: () => { calls.released++; },
    spawnSpecial: () => ({ vehicle: { x: spawn.x + 300, y: spawn.y + 100, playerControlled: false } }),
    despawnSpecial: () => { calls.despawned++; },
    incident: () => ({ x: spawn.x + 400, y: spawn.y }),
    setWeather: (k, i) => { calls.weather.push([k, i]); },
    ...(overridesFn ? overridesFn(calls) : {}),
  };
  return { svc, calls };
}

const ctx = (over = {}) => ({
  player: { x: spawn.x, y: spawn.y }, driving: true, speed: 50,
  districtKey: 'downtown', hour: 12, tier: 1, weatherKind: 'clear',
  busy: false, racePhase: 'idle', ...over,
});

/* ---- selection constraints ---- */
{
  const { svc } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(5), services: svc });
  const dayTypes = mgr.eligibleTypes(ctx()).map((e) => e.type);
  const busyTypes = mgr.eligibleTypes(ctx({ busy: true }));
  const nightTypes = mgr.eligibleTypes(ctx({ hour: 23, weatherKind: 'rain' })).map((e) => e.type);
  const footTypes = mgr.eligibleTypes(ctx({ driving: false })).map((e) => e.type);
  check('selection: busy blocks all; night+rain unlocks storm; on-foot excludes driving events',
    busyTypes.length === 0 &&
    nightTypes.includes(EventType.STORM_CELL) &&
    !footTypes.includes(EventType.STREET_RACE) && !footTypes.includes(EventType.CONGESTION) &&
    footTypes.includes(EventType.BREAKDOWN),
    `day=${dayTypes.join(',')} foot=${footTypes.join(',')}`);
}

/* ---- reach event completes and pays once ---- */
{
  const { svc } = fakeServices();
  const rewards = [];
  const mgr = new WorldActivityManager(world, {
    rng: mulberry(9), services: svc,
    onReward: (cash, xp, label) => rewards.push([cash, xp, label]),
  });
  const ev = await mgr.forceType(EventType.DELIVERY_RUSH, ctx());
  const first = ev?.objectives[0];
  mgr.update(0.1, ctx({ player: { x: first.x, y: first.y } }));
  const second = ev.objectives[1];
  mgr.update(0.1, ctx({ player: { x: second.x, y: second.y } }));
  mgr.update(0.1, ctx({ player: { x: second.x, y: second.y } }));
  check('lifecycle: reach objectives advance and pay exactly once',
    !!ev && mgr.active === null && rewards.length === 1 && rewards[0][0] === ev.reward && mgr.stats.completed === 1,
    `reward=${rewards[0]?.[0]} expected=${ev?.reward}`);
}

/* ---- breakdown assist: progress, completion fixes the car ---- */
{
  const { svc, calls } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(3), services: svc });
  const ev = await mgr.forceType(EventType.BREAKDOWN, ctx());
  const at = ev.objectives[0];
  for (let i = 0; i < 10; i++) mgr.update(0.5, ctx({ player: { x: at.x, y: at.y } }));
  check('breakdown: staying 3s completes assist and fixes the car',
    mgr.active === null && calls.fixed === 1 && calls.released === 0,
    `fixed=${calls.fixed} released=${calls.released}`);
}

/* ---- congestion: timeout releases the queue ---- */
{
  const { svc, calls } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(4), services: svc });
  const ev = await mgr.forceType(EventType.CONGESTION, ctx());
  for (let i = 0; i < 40; i++) mgr.update(2, ctx()); // 80s > 75s limit, player never moves
  check('congestion: timeout ends event and releases queued cars',
    !!ev && mgr.active === null && mgr.stats.failed === 1 && calls.congestionReleased === 1,
    `failed=${mgr.stats.failed} released=${calls.congestionReleased}`);
}

/* ---- street race delegate lifecycle ---- */
{
  const { svc } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(6), services: svc });
  const ev = await mgr.forceType(EventType.STREET_RACE, ctx());
  mgr.update(0.1, ctx({ racePhase: 'countdown' }));
  mgr.update(0.1, ctx({ racePhase: 'racing' }));
  const midActive = !!mgr.active;
  mgr.update(0.1, ctx({ racePhase: 'finished' }));
  check('race: countdown->racing->finished completes the event',
    !!ev && midActive && mgr.active === null && mgr.stats.completed === 1);
}

/* ---- cooldown + recent window prevent repetition/conflicts ---- */
{
  const { svc } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(8), services: svc });
  const ev = await mgr.forceType(EventType.EMERGENCY, ctx());
  const o = ev.objectives[0];
  mgr.update(0.1, ctx({ player: { x: o.x, y: o.y } }));
  const nowEligible = mgr.eligibleTypes(ctx()).map((e) => e.type);
  const recent = mgr._recentTypes.slice(-3);
  check('cooldowns: completed type cools down and joins recent window',
    mgr.active === null && !nowEligible.includes(EventType.EMERGENCY) && recent.includes(EventType.EMERGENCY),
    `recent=${recent.join(',')}`);
  // Busy context blocks spawning a second event entirely.
  const spawnedWhileBusy = await mgr.trySpawn(ctx({ busy: true }));
  check('conflicts: no new event while busy', spawnedWhileBusy === null && mgr.active === null);
}

/* ---- special vehicle despawns on timeout ---- */
{
  const { svc, calls } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(10), services: svc });
  const ev = await mgr.forceType(EventType.SPECIAL_VEHICLE, ctx());
  for (let i = 0; i < 20; i++) mgr.update(10, ctx()); // 200s > 180s limit
  check('special: timeout despawns the rare vehicle',
    !!ev && mgr.active === null && calls.despawned === 1, `despawned=${calls.despawned}`);
}

/* ---- env events drive weather through the service ---- */
{
  const { svc, calls } = fakeServices();
  const mgr = new WorldActivityManager(world, { rng: mulberry(12), services: svc });
  const ev = await mgr.forceType(EventType.STORM_CELL, ctx({ hour: 18, weatherKind: 'rain' }));
  const setStorm = calls.weather.some(([k]) => k === 'storm');
  const shelter = ev?.objectives[0];
  if (shelter) mgr.update(0.1, ctx({ hour: 18, player: { x: shelter.x, y: shelter.y } }));
  const cleared = calls.weather.some(([k, i]) => k === 'clear' && i === 0);
  check('environmental: storm cell sets storm weather, completing clears it',
    !!ev && setStorm && mgr.active === null && cleared,
    `calls=${JSON.stringify(calls.weather)}`);
}

console.log(failures ? `\nPHASE 13 FAILURES: ${failures}` : '\nPHASE 13 EVENTS TEST PASS');
process.exit(failures ? 1 : 0);
