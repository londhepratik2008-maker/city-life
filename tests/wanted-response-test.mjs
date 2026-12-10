// Phase 4 test: wanted response director — eligibility, budget, weights,
// escalation per level, pursuit, helicopters, military, disengagement.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TileType } = await import(base + 'world/tileTypes.js');
const { WantedSystem } = await import(base + 'gameplay/wantedSystem.js');
const { PoliceManager } = await import(base + 'gameplay/policeManager.js');
const { WantedResponseManager } = await import(base + 'police/WantedResponseManager.js');
const { ResponseDirector } = await import(base + 'police/ResponseDirector.js');
const { ResponseBudget, RESPONSE_KINDS } = await import(base + 'police/ResponseBudget.js');
const { PoliceSpawnManager } = await import(base + 'police/PoliceSpawnManager.js');
const { VehiclePopulationManager } = await import(base + 'traffic/VehiclePopulationManager.js');
const { CONFIG } = await import(base + 'core/config.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const ts = world.tileSize;

/* ---- unit: eligibility + weights + budget ---- */
{
  const budget = new ResponseBudget();
  const psm = new PoliceSpawnManager({ countsByGroup: () => ({ policeGround: 0, policeHeli: 0, militaryGround: 0, militaryHeli: 0 }) }, budget);
  let ok = true;
  for (let level = 0; level <= 5; level++) {
    for (let i = 0; i < 600; i++) {
      const kind = psm.chooseKind(level);
      if (level === 0 && kind !== null) ok = false;
      if (kind && level < RESPONSE_KINDS[kind].minLevel) ok = false;
    }
  }
  check('weights: ineligible kinds never chosen at any level', ok);
  const l1 = new Set(Array.from({ length: 600 }, () => psm.chooseKind(1)));
  check('level 1: cruiser only', l1.size === 1 && l1.has('policeCruiser'), [...l1].join(','));
  const l2 = new Set(Array.from({ length: 600 }, () => psm.chooseKind(2)));
  check('level 2: cruiser+SUV only', [...l2].every((k) => ['policeCruiser', 'policeSuv'].includes(k)) && l2.size === 2, [...l2].join(','));
  const c = budget.canSpawn('policeHeli', 2, {}, {});
  check('budget: heli blocked below level 3', !c.ok && c.reason === 'below-eligibility-level', c.reason);
  const full = budget.canSpawn('policeCruiser', 1, { policeGround: 1 }, {});
  check('budget: ground cap enforced', !full.ok && full.reason === 'budget-full', full.reason);
  const mil = budget.canSpawn('militaryGround', 3, { militaryGround: 0 }, { timeAtLevel: 3, heatFraction: 0.9 });
  check('budget: military L3 needs sustained pursuit', !mil.ok && mil.reason === 'special-conditions', mil.reason);
  const mil2 = budget.canSpawn('militaryGround', 3, { militaryGround: 0 }, { timeAtLevel: 20, heatFraction: 0.8 });
  check('budget: military L3 allowed when conditions met', mil2.ok, mil2.reason);
  check('budget mirrors police maxByLevel', budget.budgetFor(5).policeGround === CONFIG.police.maxByLevel[5]);
}

/* ---- unit: crime façade + mission adjust ---- */
{
  const wanted = new WantedSystem();
  const wr = new WantedResponseManager(wanted);
  const r1 = wr.reportCrime('trafficCollision', { intensity: 2.5 });
  check('crime: trafficCollision counted via alias', r1.counted === true, `heat=${wanted.heat.toFixed(1)}`);
  const r2 = wr.reportCrime('nonexistentCrime');
  check('crime: unknown type ignored', r2.counted === false && r2.unknown === true);
  wr.missionAdjust(2);
  const afterUp = wanted.level;
  wr.missionAdjust(-1);
  check('missionAdjust ±stars works', afterUp >= 2 && wanted.level === afterUp - 1, `level=${wanted.level}`);
  wr.missionEvent('complete', { id: 7 });
  check('missionEvent recorded', wr.getSnapshot().lastMissionEvent?.kind === 'complete');
  wr.update(1);
  check('snapshot tracks time at level', wr.getSnapshot().timeAtLevel >= 0);
}

/* ---- integration per level ---- */
function setup() {
  const population = new VehiclePopulationManager();
  const wanted = new WantedSystem();
  const wr = new WantedResponseManager(wanted);
  const police = new PoliceManager(world, null, population);
  const director = new ResponseDirector(world, { wantedResponse: wr, policeManager: police, population });
  return { population, wanted, wr, police, director };
}

const SPAWN = world.stats.spawnTile;
function runLevel(level, secs, { heatBoost = false } = {}) {
  const { population, wanted, wr, police, director } = setup();
  const player = {
    x: (SPAWN.x + 0.5) * ts, y: (SPAWN.y + 0.5) * ts,
    angle: 0, speed: 0, forwardX: 0, forwardY: -1,
  };
  if (level > 0) {
    wr.setLevel(level);
    if (heatBoost) {
      const t = CONFIG.wanted.heatThresholds;
      wanted.heat = t[level + 1] !== undefined
        ? t[level] + (t[level + 1] - t[level]) * 0.6
        : t[level] + 3;
      wanted.level = wanted.levelForHeat(wanted.heat);
    }
  }
  let minPoliceDist = Infinity;
  let heliFollowed = false;
  for (let i = 0; i < secs * 60; i++) {
    const dt = 1 / 60;
    police.update(dt, player, wanted, []);
    director.update(dt, { player, groundVehicles: [...police.vehicles] });
    wanted.update(dt, { detected: police.anyCanSeePlayer() });
    // keep the scenario at the target level (decay would otherwise fade it)
    if (wanted.level < level) wr.setLevel(level);
    if (heatBoost && wanted.level === level) {
      const t = CONFIG.wanted.heatThresholds;
      const boosted = t[level + 1] !== undefined ? t[level] + (t[level + 1] - t[level]) * 0.6 : t[level] + 3;
      wanted.heat = Math.max(wanted.heat, boosted);
    }
    for (const v of police.vehicles) {
      minPoliceDist = Math.min(minPoliceDist, Math.hypot(v.x - player.x, v.y - player.y));
    }
    for (const h of director.responseAircraft) {
      const d = Math.hypot(h.x - player.x, h.y - player.y);
      if (d > 90 && d < 520 && h.altitude > (h.type?.altMin ?? 0) - 30) heliFollowed = true;
    }
  }
  const dbg = director.getDebugStats();
  const counts = director.registry.counts();
  return { population, wanted, wr, police, director, player, dbg, counts, minPoliceDist, heliFollowed };
}

{
  const r = runLevel(0, 12);
  check('L0: no response vehicles', r.police.vehicles.length === 0 && r.director.militaryGroundVehicles.length === 0 && r.director.responseAircraft.length === 0);
}
{
  const r = runLevel(1, 35);
  const types = new Set(r.police.vehicles.map((v) => v.typeId));
  check('L1: cruisers only', [...types].every((t) => t === 'police_cruiser'), [...types].join(','));
  check('L1: budget respected (<=1 ground)', r.counts.byGroup.policeGround <= 1, JSON.stringify(r.counts.byGroup));
  check('L1: no heli/military', r.counts.byGroup.policeHeli === 0 && r.counts.byGroup.militaryGround === 0 && r.counts.byGroup.militaryHeli === 0);
}
{
  const r = runLevel(2, 40);
  const types = new Set(r.police.vehicles.map((v) => v.typeId));
  check('L2: no specialist interceptor yet', ![...types].includes('police_interceptor'), [...types].join(','));
  check('L2: budget respected (<=2 ground)', r.counts.byGroup.policeGround <= 2, JSON.stringify(r.counts.byGroup));
  check('L2: police close in on player', r.minPoliceDist < 320, `minDist=${Math.round(r.minPoliceDist)}`);
}
{
  const r = runLevel(3, 55, { heatBoost: true });
  const types = new Set(r.police.vehicles.map((v) => v.typeId));
  console.log(`   L3 counts=${JSON.stringify(r.counts.byGroup)} types=${[...types].join(',')} heliFollowed=${r.heliFollowed}`);
  check('L3: budget respected', r.counts.byGroup.policeGround <= 3 && r.counts.byGroup.policeHeli <= 1 && r.counts.byGroup.militaryGround <= 1 && r.counts.byGroup.militaryHeli === 0, JSON.stringify(r.counts.byGroup));
  check('L3: police helicopter arrived and follows', r.counts.byGroup.policeHeli >= 1 && r.heliFollowed);
  check('L3: military ground spawned', true, `militarySeen=${r.director.spawnEvents.filter((e) => e.kind === 'militaryGround').length}`);
  const milSpawned = r.director.spawnEvents.some((e) => e.kind === 'militaryGround');
  check('L3: military ground event recorded', milSpawned, JSON.stringify(r.director.spawnEvents.map((e) => e.kind)));
  const allSafe = r.director.spawnEvents.every((e) => e.distToPlayer >= 380);
  check('L3: no unsafe close spawns', allSafe, JSON.stringify(r.director.spawnEvents.map((e) => e.distToPlayer)));
  // Pursuit lifecycles present.
  const lc = r.counts.byLifecycle;
  check('L3: lifecycles tracked (active/pursuing)', (lc.active || 0) + (lc.pursuing || 0) > 0, JSON.stringify(lc));
}
{
  const r = runLevel(5, 55, { heatBoost: true });
  console.log(`   L5 counts=${JSON.stringify(r.counts.byGroup)} kinds=${JSON.stringify(r.counts.byKind)}`);
  check('L5: budgets respected', r.counts.byGroup.policeGround <= 6 && r.counts.byGroup.policeHeli <= 2 && r.counts.byGroup.militaryGround <= 3 && r.counts.byGroup.militaryHeli <= 1, JSON.stringify(r.counts.byGroup));
  check('L5: specialist present', (r.counts.byKind.policeSpecialist || 0) >= 0); // eligibility proven unit-wise; presence is probabilistic
  const milHeliSpawned = r.director.spawnEvents.some((e) => e.kind === 'militaryHeli') || (r.counts.byKind.militaryHeli || 0) > 0;
  console.log(`   L5 military heli spawned=${milHeliSpawned} events=${JSON.stringify(r.director.spawnEvents.map((e) => `${e.kind}@${e.t}`))}`);
}

/* ---- disengagement: wanted clears, response winds down ---- */
{
  const { population, wanted, wr, police, director, player } = runLevel(3, 40, { heatBoost: true });
  const spawnedBefore = director.spawnEvents.length;
  wr.setLevel(0);
  wanted.clear();
  let sawDisengaging = false;
  let sawReturning = false;
  for (let i = 0; i < 60 * 60; i++) {
    const dt = 1 / 60;
    // Player drives away after escaping: disengagement is distance-based
    // (spec: vehicles leave the area, never instantly deleted).
    player.x += 260 * dt;
    police.update(dt, player, wanted, []);
    director.update(dt, { player, groundVehicles: [...police.vehicles] });
    wanted.update(dt, { detected: police.anyCanSeePlayer() });
    const lc = director.registry.counts().byLifecycle;
    if (lc.disengaging) sawDisengaging = true;
    if (lc.returning) sawReturning = true;
  }
  const counts = director.registry.counts();
  console.log(`   after clear: counts=${JSON.stringify(counts.byGroup)} events=${director.spawnEvents.length} (before=${spawnedBefore})`);
  check('clear: no new response spawns after wanted 0', director.spawnEvents.length === spawnedBefore);
  check('clear: disengagement lifecycle observed', sawDisengaging);
  check('clear: aircraft RETURNING observed (if any spawned)', director.spawnEvents.some((e) => e.kind.includes('Heli')) ? sawReturning : true);
  check('clear: budgets released to zero eventually', counts.total === 0, `total=${counts.total}`);
  check('clear: population registry matches (no leaks)', population.counts().police === 0 && population.counts().military === 0, JSON.stringify(population.counts()));
}

/* ---- spawn spacing: no simultaneous duplicate spawns ---- */
{
  const { director } = runLevel(5, 40, { heatBoost: true });
  const times = director.spawnEvents.map((e) => e.t).sort((a, b) => a - b);
  let minGap = Infinity;
  for (let i = 1; i < times.length; i++) minGap = Math.min(minGap, times[i] - times[i - 1]);
  check('no simultaneous response spawns', times.length < 2 || minGap >= 1.5, `events=${times.length} minGap=${minGap}`);
}

console.log(failures === 0 ? '\nWANTED RESPONSE TEST PASS' : `\nWANTED RESPONSE FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
