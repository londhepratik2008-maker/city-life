// Dynamic vehicle population (Phase 2 spec): director, validation,
// density, lifecycle, pooling, cleanup protection, player scenarios.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TileType } = await import(base + 'world/tileTypes.js');
const { TrafficManager } = await import(base + 'traffic/trafficManager.js');
const { VehiclePopulationManager } = await import(base + 'traffic/VehiclePopulationManager.js');
const { VehicleSpawnDirector } = await import(base + 'traffic/VehicleSpawnDirector.js');
const { TRAFFIC_SPAWN_CONFIG, VEHICLE_CATEGORIES, LIFECYCLE } = await import(base + 'traffic/TrafficSpawnConfig.js');
const { SpawnValidator } = await import(base + 'traffic/SpawnValidator.js');
const { DistrictDensityManager } = await import(base + 'traffic/DistrictDensityManager.js');
const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const ts = world.tileSize;
const mkCamera = (x, y) => ({ x, y, width: 1280, height: 720, zoom: 1 });
const mkPlayer = (tx, ty, angle = 0, speed = 0) => ({
  x: (tx + 0.5) * ts, y: (ty + 0.5) * ts, angle, speed,
  forwardX: Math.sin(angle), forwardY: -Math.cos(angle),
});

/* ---- config sanity ---- */
check('radii ordered spawn<active<cleanup', TRAFFIC_SPAWN_CONFIG.spawnRadiusScreens < TRAFFIC_SPAWN_CONFIG.activeRadiusScreens && TRAFFIC_SPAWN_CONFIG.activeRadiusScreens < TRAFFIC_SPAWN_CONFIG.cleanupRadiusScreens);
check('caps soft<=absolute', TRAFFIC_SPAWN_CONFIG.softCap <= TRAFFIC_SPAWN_CONFIG.absoluteCap, `${TRAFFIC_SPAWN_CONFIG.softCap}/${TRAFFIC_SPAWN_CONFIG.absoluteCap}`);
check('district table per spec', TRAFFIC_SPAWN_CONFIG.districtDensity.downtown === 1 && TRAFFIC_SPAWN_CONFIG.districtDensity.entertainment === 0.85 && TRAFFIC_SPAWN_CONFIG.districtDensity.residential === 0.55 && TRAFFIC_SPAWN_CONFIG.districtDensity.industrial === 0.4 && TRAFFIC_SPAWN_CONFIG.districtDensity.outer === 0.25);

/* ---- validator unit checks ---- */
{
  const v = new SpawnValidator(world);
  const cam = mkCamera(world.spawn.x, world.spawn.y);
  const player = mkPlayer(world.stats.spawnTile.x, world.stats.spawnTile.y);
  // Inside an intersection rect must reject.
  const inter = world.intersections[0];
  const r1 = v.validate({ tx: inter.x, ty: inter.y }, { vehicles: [], player, camera: cam, spawnRadiusPx: 1e9 });
  check('validator rejects inside-intersection', !r1.ok && r1.reason === 'inside-intersection', `${r1.reason}`);
  // Building/no-road tile must reject.
  const r2 = v.validate({ tx: 2, ty: 2 }, { vehicles: [], player, camera: cam, spawnRadiusPx: 1e9 });
  check('validator rejects no-road', !r2.ok && (r2.reason === 'no-road' || r2.reason === 'out-of-world' || r2.reason === 'inside-intersection'), `${r2.reason}`);
  // Visible point (on the player/camera centre) must reject.
  const r3 = v.validate({ tx: world.stats.spawnTile.x, ty: world.stats.spawnTile.y }, { vehicles: [], player: null, camera: cam, spawnRadiusPx: 1e9 });
  check('validator rejects on-screen spawn point', !r3.ok, `${r3.reason}`);
}

/* ---- district density ---- */
{
  const ddm = new DistrictDensityManager(world);
  const downtown = ddm.factorAtTile(40, 40);
  const industrial = ddm.factorAtTile(40, 160);
  check('downtown density > industrial', downtown > industrial, `${downtown} vs ${industrial}`);
  check('wanted scale rises', ddm.wantedScale(5) > ddm.wantedScale(0), `${ddm.wantedScale(0)}->${ddm.wantedScale(5)}`);
}

/* ---- integration: stationary player ---- */
function runScenario({ name, secs, movePlayer, startTile, checkFn }) {
  const population = new VehiclePopulationManager();
  const spawnEvents = [];
  const tm = new TrafficManager(world, null, { population });
  // Wrap director onSpawn to record camera view at spawn time.
  const origOnSpawn = tm.director.onSpawn;
  tm.director.onSpawn = (vehicle, spot) => {
    spawnEvents.push({ x: spot.x, y: spot.y, camX: tm.cameraRef?.x, camY: tm.cameraRef?.y });
    if (origOnSpawn) origOnSpawn(vehicle, spot);
  };
  const player = mkPlayer(startTile[0], startTile[1]);
  const camera = mkCamera(player.x, player.y);
  let maxPop = 0;
  let onRoad = 0;
  let solid = 0;
  let samples = 0;
  const steps = Math.round(secs * 60);
  for (let i = 0; i < steps; i++) {
    const dt = 1 / 60;
    if (movePlayer) movePlayer(player, camera, dt, i);
    camera.x = player.x; camera.y = player.y;
    tm.update(dt, camera, player);
    maxPop = Math.max(maxPop, tm.vehicles.length);
    if (i % 30 === 0) {
      for (const veh of tm.vehicles) {
        samples++;
        const tile = world.tileAt(Math.floor(veh.x / ts), Math.floor(veh.y / ts));
        if (tile === TileType.ROAD) onRoad++;
        if (world.isSolidAtPixel(veh.x, veh.y)) solid++;
      }
    }
  }
  const visibleSpawns = spawnEvents.filter((e) => {
    if (e.camX === undefined) return false;
    return Math.abs(e.x - e.camX) <= 640 + 64 && Math.abs(e.y - e.camY) <= 360 + 64;
  });
  const dbg = tm.getSpawnDebug();
  console.log(`-- ${name}: popEnd=${tm.vehicles.length} maxPop=${maxPop} spawned=${dbg.spawned} recycled=${dbg.recycled} attempts=${dbg.attempts} rejected=${dbg.rejected}`);
  check(`${name}: no spawn inside viewport`, visibleSpawns.length === 0, `visibleSpawns=${visibleSpawns.length}/${spawnEvents.length}`);
  check(`${name}: population within absolute cap`, maxPop <= TRAFFIC_SPAWN_CONFIG.absoluteCap, `max=${maxPop}`);
  check(`${name}: vehicles on road`, samples === 0 || onRoad / samples > 0.97, `${onRoad}/${samples}`);
  check(`${name}: none inside solid`, solid === 0, `solid=${solid}`);
  if (checkFn) checkFn(tm, dbg, player, camera);
  return tm;
}

const spawn = world.stats.spawnTile;
runScenario({
  name: 'stationary player', secs: 45, startTile: [spawn.x, spawn.y],
  checkFn: (tm, dbg) => {
    check('stationary: population seeded & alive', tm.vehicles.length >= 8, `pop=${tm.vehicles.length}`);
    check('stationary: seeded within nearby target band', dbg.nearby >= 8, `nearby=${dbg.nearby} target=${dbg.target}`);
  },
});

runScenario({
  name: 'fast driving east', secs: 30, startTile: [spawn.x, spawn.y],
  movePlayer: (p, _c, dt) => {
    p.x += 520 * dt; p.angle = Math.PI / 2; p.speed = 520;
    if (p.x > world.pixelWidth - 800) { p.x = world.pixelWidth - 800; p.angle = -Math.PI / 2; }
    if (p.x < 800) { p.x = 800; p.angle = Math.PI / 2; }
  },
  checkFn: (tm, dbg) => {
    check('fast: recycling happened', dbg.recycled > 0, `recycled=${dbg.recycled} pooled=${dbg.pooled}`);
    check('fast: pool reuse kicked in', tm.director.spawnManager.stats.reused > 0, JSON.stringify(tm.director.spawnManager.stats));
  },
});

runScenario({
  name: 'district change (downtown->industrial)', secs: 25, startTile: [40, 40],
  movePlayer: (p, _c, dt, i) => { if (i > 600) { p.y += 300 * dt; p.speed = 300; } },
  checkFn: (tm, dbg, player) => {
    const loc = world.locationAtPixel(player.x, player.y);
    console.log(`   end loc=${loc.name} factor=${dbg.factor} target=${dbg.target} key=${dbg.district.districtKey}`);
    check('district: crossed out of downtown southward', ['industrial', 'docks', 'waterfront'].includes(loc.key), `key=${loc.key}`);
    check('district: factor dropped for industrial', dbg.factor < 0.75, `factor=${dbg.factor} target=${dbg.target}`);
    check('district: population follows lower target', tm.vehicles.length <= 22, `pop=${tm.vehicles.length}`);
  },
});

/* ---- full population cap ---- */
{
  const population = new VehiclePopulationManager();
  const tm = new TrafficManager(world, null, { population });
  tm.maxVehicles = 6;
  const player = mkPlayer(spawn.x, spawn.y);
  const camera = mkCamera(player.x, player.y);
  for (let i = 0; i < 60 * 20; i++) tm.update(1 / 60, camera, player);
  check('cap override: population stops at cap', tm.vehicles.length <= 6, `pop=${tm.vehicles.length}`);
  let maxLater = tm.vehicles.length;
  for (let i = 0; i < 60 * 10; i++) { tm.update(1 / 60, camera, player); maxLater = Math.max(maxLater, tm.vehicles.length); }
  check('cap override: population never exceeds cap', maxLater <= 6, `max=${maxLater}`);
}

/* ---- protected pursuit / mission vehicles survive cleanup ---- */
{
  const population = new VehiclePopulationManager();
  const director = new VehicleSpawnDirector(world, { population });
  const far = new TrafficVehicle(world, { x: 300 * ts, y: 60 * ts, speed: 0 });
  population.register(far, { category: VEHICLE_CATEGORIES.POLICE, protected: true, state: LIFECYCLE.ACTIVE });
  const civ = new TrafficVehicle(world, { x: 301 * ts, y: 60 * ts, speed: 0 });
  population.register(civ, { category: VEHICLE_CATEGORIES.CIVILIAN, state: LIFECYCLE.ACTIVE });
  // A protected (mission-critical) civilian far away must also survive.
  const prot = new TrafficVehicle(world, { x: 302 * ts, y: 60 * ts, speed: 0 });
  population.register(prot, { category: VEHICLE_CATEGORIES.MISSION_CRITICAL, protected: true, state: LIFECYCLE.ACTIVE });
  const camera = mkCamera(world.spawn.x, world.spawn.y);
  const radii = director.points.radiiFor(camera, null);
  const res = director.cleanupManager.cleanup({ camera, radii });
  check('cleanup recycles distant civilian', !population.has(civ) && res.recycled >= 1, `recycled=${res.recycled}`);
  check('cleanup never touches protected police', population.has(far) && population.isProtected(far));
  check('protected mission-critical survives cleanup', population.has(prot) && population.isProtected(prot));
  const counts = population.counts();
  check('separate category counters', counts.police === 1 && counts.civilian === 0 && counts.military === 0 && counts.missionCritical === 1, JSON.stringify(counts));
}

/* ---- recycling returns pooled objects for reuse ---- */
{
  const population = new VehiclePopulationManager();
  const tm = new TrafficManager(world, null, { population });
  const player = mkPlayer(spawn.x, spawn.y);
  const camera = mkCamera(player.x, player.y);
  for (let i = 0; i < 60 * 8; i++) tm.update(1 / 60, camera, player);
  const firstIds = new Set(tm.vehicles);
  // Teleport the camera away: everything distant recycles into the pool.
  camera.x += 6000; camera.y += 3000; player.x = camera.x; player.y = camera.y;
  for (let i = 0; i < 60 * 3; i++) tm.update(1 / 60, camera, player);
  check('teleport flush recycles old population', tm.director.cleanupManager.stats.recycled > 0, `recycled=${tm.director.cleanupManager.stats.recycled} pooled=${tm.director.spawnManager.poolSize}`);
  const reused = tm.vehicles.some((v) => firstIds.has(v));
  check('pooled objects reused after flush', reused, `reusedAny=${reused}`);
}

console.log(failures === 0 ? '\nSPAWN DIRECTOR TEST PASS' : `\nSPAWN DIRECTOR FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
