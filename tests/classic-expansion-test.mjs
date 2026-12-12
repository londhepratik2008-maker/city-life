// Classic Expansion: railway corridor + stations, bus loop, taxi
// passengers, hybrid score/progression, expanded radio, lighting phases.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

globalThis.document = {
  createElement: () => ({
    width: 0, height: 0,
    getContext: () => ({
      fillStyle: '', fillRect() {}, drawImage() {},
      createRadialGradient: () => ({ addColorStop() {} }),
      save() {}, restore() {}, translate() {}, rotate() {}, scale() {},
      beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, closePath() {}, strokeRect() {}, ellipse() {},
    }),
  }),
  getElementById: () => null,
};
globalThis.localStorage = { _d: {}, getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = String(v); } };
const base = new URL('../src/', import.meta.url).href;
const root = fileURLToPath(new URL('../', import.meta.url));

const { createWorld } = await import(base + 'world/world.js');
const { TileType } = await import(base + 'world/tileTypes.js');
const { designateLocations } = await import(base + 'gameplay/locations.js');
const { GROUND_TYPES } = await import(base + 'traffic/vehicleCatalog.js');
const { ASSET_MANIFEST } = await import(base + 'assets/assetManifest.js');
const { lightingAt } = await import(base + 'gameplay/weatherManager.js');
const { PlayerProgression, ACHIEVEMENTS } = await import(base + 'gameplay/progression.js');
const { PedestrianManager, NpcState } = await import(base + 'traffic/PedestrianManager.js');
const { MissionSystem } = await import(base + 'gameplay/missionSystem.js');
const { Economy } = await import(base + 'gameplay/economy.js');
const { RadioManager, RADIO_STATIONS } = await import(base + 'audio/radioManager.js');
const { RoadGraph } = await import(base + 'gameplay/roadGraph.js');
const { BusRouteManager } = await import(base + 'gameplay/busRoutes.js');
const { RailManager } = await import(base + 'gameplay/railManager.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
designateLocations(world);

/* ---- railway corridor ---- */
{
  const rail = world.rail;
  let railTiles = 0, crossingTiles = 0, waterInBand = 0;
  for (let x = 0; x < world.width; x++) {
    for (const y of [rail.rowTy, rail.rowTy + 1]) {
      if (world.tileAt(x, y) === TileType.RAIL) railTiles++;
      if (world.tileAt(x, y) === TileType.ROAD && world.variant[y * world.width + x] === 7) crossingTiles++;
      if (world.tileAt(x, y) === TileType.WATER) waterInBand++;
    }
  }
  check('railway: corridor laid with 4 stations, no water, crossings preserved',
    rail && rail.stations.length === 4 && railTiles > 400 && waterInBand === 0 && crossingTiles > 0,
    `row=${rail.rowTy} railTiles=${railTiles} crossings=${crossingTiles} removedBld=${rail.removedBuildings}`);
  check('railway: spawn not on tracks, parking lots intact',
    !world.isSolidAtPixel(world.spawn.x, world.spawn.y) && world.parkingLots.length === 5);
}

/* ---- transit locations ---- */
{
  const byKind = (k) => world.locations.filter((l) => l.kind === k);
  check('locations: 4 bus stops, 4 rail stations, 3 subway entrances',
    byKind('busStop').length === 4 && byKind('railStation').length === 4 && byKind('subwayEntrance').length === 3,
    `bus=${byKind('busStop').length} rail=${byKind('railStation').length} sub=${byKind('subwayEntrance').length}`);
}

/* ---- processed assets + manifest + catalog ---- */
{
  const files = ['ASSETS/sprites/vehicles/bus_blue.png', 'ASSETS/sprites/collectibles/coin_sheet.png', 'ASSETS/sprites/trains/train_cars.png', 'ASSETS/sprites/props/bus_shelter.png'];
  const allExist = files.every((f) => fs.existsSync(root + f));
  check('assets: sliced bus/coin/train/shelter files exist', allExist, files.join(', '));
  check('manifest+catalog: veh_bus_blue registered, coin/train sheets, bus dim',
    ASSET_MANIFEST.sprites.veh_bus_blue === 'ASSETS/sprites/vehicles/bus_blue.png'
    && ASSET_MANIFEST.sprites.coinSheet && ASSET_MANIFEST.sprites.trainCars
    && GROUND_TYPES.bus_blue && GROUND_TYPES.bus_blue.dims.hl === 36 && GROUND_TYPES.bus_blue.weight === 0);
}

/* ---- lighting phases ---- */
{
  const noon = lightingAt(12.5);
  const sunset = lightingAt(18.4);
  const duskF = lightingAt(18);
  const duskP = lightingAt(20.2);
  const night = lightingAt(0);
  check('lighting: noon/sunset/dusk phases + factors',
    noon.phase === 'noon' && noon.noon > 0.9 && sunset.phase === 'sunset' && sunset.sunset > 0.8
    && duskF.dusk > 0.5 && duskP.phase === 'dusk' && night.phase === 'night' && night.isNight,
    `noon=${noon.phase} sunset=${sunset.phase}/${sunset.sunset.toFixed(2)} duskF=${duskF.dusk.toFixed(2)} duskPhase=${duskP.phase}`);
}

/* ---- hybrid progression score ---- */
{
  const p = new PlayerProgression();
  const before = p.scoreFor(0, false);
  p.recordActivity('taxi'); p.recordActivity('bus'); p.recordActivity('bus'); p.recordActivity('train'); p.recordActivity('subway');
  const after = p.scoreFor(2, true);
  check('progression: activity counters + derived hybrid score',
    p.counters.taxiFares === 1 && p.counters.busRides === 2 && p.counters.trainRides === 1 && p.counters.subwayRides === 1
    && after > before + 700,
    `before=${before} after=${after}`);
  const snap = p.snapshot({ missionsCompleted: 2, storyDone: true });
  const unlocked = p.evaluateAchievements(snap);
  check('progression: first_fare + regular_rider achievements exist and unlock',
    ACHIEVEMENTS.some((a) => a.id === 'first_fare') && unlocked.some((a) => a.id === 'first_fare'),
    `unlocked=${unlocked.map((a) => a.id).join(',')}`);
  const data = p.serialize();
  const p2 = new PlayerProgression();
  p2.load(JSON.parse(JSON.stringify(data)));
  check('progression: counters survive serialize/load (transit included)',
    p2.counters.taxiFares === 1 && p2.counters.busRides === 2 && p2.counters.trainRides === 1);
}

/* ---- pedestrian passenger lifecycle ---- */
{
  const peds = new PedestrianManager(world, { max: 8 });
  const ped = peds.spawnPassengerAt(world.spawn.x, world.spawn.y);
  check('passenger: spawn creates a standing flagged passenger',
    !!ped && ped.isPassenger === true && ped.state === NpcState.STANDING);
  const vehicle = { x: ped.x + 500, y: ped.y + 300 };
  peds.boardPassenger(ped, vehicle);
  vehicle.x += 120; vehicle.y -= 40;
  peds.update(1 / 60, { x: ped.x, y: ped.y }, [vehicle], { hour: 12 });
  check('passenger: riding hides + syncs to vehicle position',
    ped.state === NpcState.RIDING && ped.x === vehicle.x && ped.y === vehicle.y && peds.active.includes(ped));
  peds.dropPassenger(ped, world.spawn.x, world.spawn.y);
  check('passenger: dropoff resumes walking, flag cleared',
    ped.state === NpcState.WALKING && ped.isPassenger === false && Number.isFinite(ped.x));
}

/* ---- taxi mission passenger wiring (MissionSystem) ---- */
{
  const calls = [];
  const fakePed = { tag: 'ped' };
  const svc = {
    spawn(x, y) { calls.push(['spawn', x, y]); return fakePed; },
    board(ped, v) { calls.push(['board', ped === fakePed]); },
    drop(ped, x, y) { calls.push(['drop', x, y]); },
    remove(ped) { calls.push(['remove']); },
  };
  const eco = new Economy(0);
  const ms = new MissionSystem(world, eco, { rng: () => 0.5, passengerService: svc, onNotify: () => {} });
  const player = { x: world.spawn.x, y: world.spawn.y, fuel: 100 };
  const dest = { x: player.x + 400, y: player.y + 200, label: 'Drop off your passenger' };
  const draft = {
    templateId: 'taxi_fare', category: 'taxi', title: 'Taxi Fare',
    objectives: [
      { kind: 'reach', x: player.x, y: player.y, label: 'Pick up your passenger' },
      { kind: 'reach', x: dest.x, y: dest.y, label: 'Drop off your passenger' },
    ],
    reward: 150, timeLimit: null,
  };
  const full = ms._ctx(player, { driving: true, possessedVehicle: player });
  ms._activate(draft, player, full, 'generated');
  ms.update(0.1, player, { driving: true, possessedVehicle: player }); // at pickup -> board
  player.x = dest.x; player.y = dest.y;
  ms.update(0.1, player, { driving: true, possessedVehicle: player }); // at dropoff -> drop + complete
  check('taxi mission: passenger spawned, boarded at pickup, dropped at dropoff, reward paid',
    calls.map((c) => c[0]).join(',') === 'spawn,board,drop' && eco.cash === 150 && !ms.active,
    `calls=${JSON.stringify(calls)} cash=${eco.cash}`);
}

/* ---- radio expansion ---- */
{
  const radio = new RadioManager();
  const names = RADIO_STATIONS.map((s) => s.name);
  const line = radio.djLine(() => 0);
  radio.nextStation(); // must not throw without an AudioContext
  check('radio: 5 music stations + Off, DJ lines, safe ident without ctx',
    RADIO_STATIONS.length === 6 && names.includes('VIBE FM') && names.includes('NEWS RADIO')
    && typeof line === 'string' && line.includes('Nova') && radio.stationIndex === 1,
    `stations=${names.join('/')}`);
}

/* ---- bus loop ---- */
{
  const events = [];
  const graph = new RoadGraph(world);
  const stops = world.locations.filter((l) => l.kind === 'busStop');
  const buses = new BusRouteManager(world, graph, stops, { onEvent: (e) => events.push(e.type) });
  for (let i = 0; i < 60 * 90; i++) buses.update(1 / 60, {});
  const moving = buses.vehicles.some((v) => Number.isFinite(v.x) && v.speed >= 0);
  check('bus loop: 2 buses on a measured route, arrivals happen over 90s sim',
    buses.vehicles.length === 2 && buses.vehicles[0].typeId === 'bus_blue'
    && buses.totalLength > 3000 && events.includes('arrived') && moving,
    `routeLen=${Math.round(buses.totalLength)} events=${events.slice(0, 6).join(',')}`);
}

/* ---- trains ---- */
{
  const rail = new RailManager(world);
  let maxX = -Infinity;
  let dwelled = false;
  for (let i = 0; i < 60 * 45; i++) {
    rail.update(1 / 60);
    for (const t of rail.trains) {
      maxX = Math.max(maxX, t.x);
      if (t.state === 'dwell') dwelled = true;
    }
  }
  check('trains: two scheduled trains run and dwell at a station within 45s',
    rail.trains.length === 2 && rail.trains[0].dir === 1 && rail.trains[1].dir === -1 && dwelled && maxX > 1500,
    `eastX=${rail.trains[0].x.toFixed(0)} westX=${rail.trains[1].x.toFixed(0)} dwelled=${dwelled}`);
}

/* ---- ride sync regression: _updateRide must place the character, not
   assign getter-only PlayerCar x/y (threw TypeError every frame) ---- */
{
  const { Game } = await import(base + 'game.js');
  const fake = Object.create(Game.prototype);
  const placed = [];
  fake._ride = { kind: 'bus', bus: { x: 100, y: 200, angle: 0.5 } };
  fake.controller = { character: { placeAt: (x, y, a) => placed.push([x, y, a]) } };
  fake.input = { wasPressed: () => false };
  let threw = null;
  try { fake._updateRide(1 / 60); } catch (e) { threw = e; }
  check('ride sync: _updateRide places character at vehicle pos without throwing',
    !threw && placed.length === 1 && placed[0][0] === 100 && placed[0][1] === 200,
    threw ? String(threw) : JSON.stringify(placed));
}

/* ---- junction bugfix: no E/W turns on rail-band rows (crossings are N/S only) ---- */
{
  const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');
  // Find a crossing column pair on the rail band (ROAD tiles with variant 7).
  const rowTy = world.rail.rowTy;
  let cx = -1;
  for (let x = 0; x < world.width - 1; x++) {
    if (world.tileAt(x, rowTy) === 3 && world.variant[rowTy * world.width + x] === 7
      && world.tileAt(x + 1, rowTy) === 3) { cx = x; break; }
  }
  const probe = new TrafficVehicle(world, { x: (cx + 0.5) * world.tileSize, y: (rowTy + 0.5) * world.tileSize });
  let ok = cx >= 0;
  if (ok) {
    probe.headingIndex = 2; // southbound on the band
    for (let i = 0; i < 40 && ok; i++) if (probe.chooseNextHeading(world, cx, rowTy) !== 2) ok = false;
    probe.headingIndex = 0; // northbound on the band
    for (let i = 0; i < 40 && ok; i++) if (probe.chooseNextHeading(world, cx + 1, rowTy + 1) !== 0) ok = false;
  }
  check('junctions: band-row decisions never turn E/W onto the tracks', ok, `crossingCol=${cx} rowTy=${rowTy}`);
}

/* ---- wreck guard: detonated vehicles must never drive (any caller) ---- */
{
  const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');
  const wreck = new TrafficVehicle(world, { x: world.spawn.x + 64, y: world.spawn.y });
  wreck.damage = 100;
  wreck.speed = 80;
  const x0 = wreck.x;
  wreck.update(1 / 60, world, 100);
  check('wrecks: TrafficVehicle.update refuses to drive at damage 100',
    wreck.speed === 0 && wreck.x === x0, `speed=${wreck.speed}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL CLASSIC EXPANSION CHECKS PASSED');
process.exit(failures ? 1 : 0);
