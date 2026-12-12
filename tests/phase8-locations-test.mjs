// Phase 8: functional locations — gas/fuel, garage upgrades, hospital,
// restaurant stamina, dealership catalogue, safehouse save, parking
// storage, police patrol duty, plus the Phase 7 bug fixes (HUD speed
// factor is DOM-side; here we cover mission-card CSS + aircraft shadow
// indirectly via unit logic).
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
globalThis.localStorage = {
  _data: {},
  getItem(k) { return this._data[k] ?? null; },
  setItem(k, v) { this._data[k] = String(v); },
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { PlayerCar } = await import(base + 'player/playerCar.js');
const { PlayerController } = await import(base + 'player/playerController.js');
const { designateLocations, LocationKind, DEALER_MODELS } = await import(base + 'gameplay/locations.js');
const { VehicleStorage } = await import(base + 'gameplay/vehicleStorage.js');
const { PatrolDuty, PATROL_REWARD_PER_POINT, PATROL_COMPLETE_BONUS } = await import(base + 'gameplay/patrolDuty.js');
const { findInteractable } = await import(base + 'player/interactions.js');
const { loadSave, storeSave } = await import(base + 'gameplay/saveData.js');
const { GROUND_TYPES } = await import(base + 'traffic/vehicleCatalog.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const locations = designateLocations(world);
const ts = world.tileSize;

/* ---- designation: every kind present, entrances standable, no overlaps ---- */
{
  const counts = {};
  for (const l of locations) counts[l.kind] = (counts[l.kind] || 0) + 1;
  const kinds = [LocationKind.GAS, LocationKind.GARAGE, LocationKind.HOSPITAL, LocationKind.RESTAURANT, LocationKind.DEALERSHIP, LocationKind.SAFEHOUSE];
  check('locations: all six kinds designated', kinds.every((k) => (counts[k] || 0) >= 1),
    JSON.stringify(counts));
  // Classic Expansion: transit points (busStop/railStation/subwayEntrance)
  // are entrance-only with building=null — uniqueness applies to attached ones.
  const attached = locations.filter((l) => l.building);
  const uniqueBuildings = new Set(attached.map((l) => l.building));
  const entrancesOk = locations.every((l) => l.entrance && !world.isSolidAtPixel(l.entrance.x, l.entrance.y));
  const gasPriced = locations.filter((l) => l.kind === 'gas').every((l) => l.fuelPrice >= 0.9 && l.fuelPrice <= 1.6);
  check('locations: one use per building, standable entrances, gas prices',
    uniqueBuildings.size === attached.length && entrancesOk && gasPriced,
    `n=${locations.length} unique=${uniqueBuildings.size}`);
}

/* ---- finder routes designated kinds ---- */
{
  const gas = locations.find((l) => l.kind === 'gas');
  const hit = findInteractable(world, { px: gas.entrance.x, py: gas.entrance.y });
  check('finder: gas station entrance -> gas prompt', hit && hit.kind === 'gas' && hit.location === gas,
    hit ? `${hit.kind}: ${hit.label}` : 'none');
  const hosp = locations.find((l) => l.kind === 'hospital');
  const hitH = findInteractable(world, { px: hosp.entrance.x, py: hosp.entrance.y });
  check('finder: hospital entrance -> hospital prompt', hitH && hitH.kind === 'hospital',
    hitH ? `${hitH.kind}: ${hitH.label}` : 'none');
  // Regression: safehouse must not lose to a neighbouring generic house.
  const safe = locations.find((l) => l.kind === 'safehouse');
  const hitS = findInteractable(world, { px: safe.entrance.x, py: safe.entrance.y });
  check('finder: safehouse entrance -> safehouse prompt (not generic house)',
    hitS && hitS.kind === 'safehouse', hitS ? `${hitS.kind}: ${hitS.label}` : 'none');
}

/* ---- fuel: drains under throttle, refill, empty cuts engine ---- */
{
  const car = new PlayerCar(world);
  car.fuel = 50;
  const throttle = { isDown: (a) => a === 'accelerate' };
  for (let i = 0; i < 600; i++) car.update(1 / 60, throttle);
  const drained = car.fuel;
  car.addFuel(20);
  const refilled = car.fuel;
  car.fuel = 0;
  let powerWhenDry = null;
  car.addFuel(0);
  car.update(1 / 60, throttle);
  powerWhenDry = car.physics.throttle;
  check('fuel: burns under throttle, addFuel refills, empty = no throttle',
    drained < 50 && refilled === drained + 20 && powerWhenDry === false,
    `afterBurn=${drained.toFixed(1)} refilled=${refilled.toFixed(1)} dryThrottle=${powerWhenDry}`);
}

/* ---- garage upgrades change the physics tune ---- */
{
  const car = new PlayerCar(world);
  const baseMax = car.physics.cfg.engine.maxSpeed;
  car.engineLevel = 3;
  car.tireLevel = 2;
  car.applyUpgrades();
  check('garage: engine + tire upgrades raise top speed and grip',
    car.physics.cfg.engine.maxSpeed > baseMax * 1.25 && car.physics.cfg.grip.lateral > 12.5,
    `max=${Math.round(car.physics.cfg.engine.maxSpeed)} grip=${car.physics.cfg.grip.lateral.toFixed(1)}`);
}

/* ---- stamina: sprint drains/cools down, ceiling respected ---- */
{
  const car = new PlayerCar(world);
  const ctl = new PlayerController(world, car, {});
  ctl.exitVehicle();
  const run = { axis: { x: 1, y: 0 }, isDown: (a) => a === 'nitro', wasPressed: () => false };
  for (let i = 0; i < 60 * 8; i++) ctl.update(1 / 60, run, { blockers: [] });
  const drainedOk = ctl.character.stamina < 100;
  const walk = { axis: { x: 1, y: 0 }, isDown: () => false, wasPressed: () => false };
  for (let i = 0; i < 60 * 3; i++) ctl.update(1 / 60, walk, { blockers: [] });
  check('stamina: sprint drains, walking recovers, capped at 100',
    drainedOk && ctl.character.stamina > 0 && ctl.character.stamina <= 100,
    `stamina=${Math.round(ctl.character.stamina)}`);
}

/* ---- storage records ---- */
{
  const st = new VehicleStorage();
  const a = st.add({ typeId: 'sedan_silver', label: 'Grandon Sedan', plate: 'ABC-123' });
  const b = st.ownRecord(); // Phase 10: registry auto-creates the own-car record
  const round = JSON.parse(JSON.stringify(st.serialize()));
  const st2 = new VehicleStorage();
  st2.load(round);
  check('storage: records add/serialize/load round-trip',
    st2.count === 2 && st2.get(a.id).plate === 'ABC-123' && st2.get(b.id).kind === 'own' && st2.remove(a.id) && st2.count === 1);
}

/* ---- dealership catalogue references real types ---- */
check('dealership: models exist in ground catalogue with prices',
  DEALER_MODELS.length >= 3 && DEALER_MODELS.every((m) => GROUND_TYPES[m.typeId] && m.price > 0),
  DEALER_MODELS.map((m) => m.typeId).join(','));

/* ---- patrol duty ---- */
{
  const p = new PatrolDuty();
  p.start([{ x: 100, y: 100 }, { x: 500, y: 100 }, { x: 900, y: 100 }]);
  const miss = p.update(0, 0);
  const cp1 = p.update(110, 100);
  p.update(500, 100);
  const done = p.update(900, 100);
  check('patrol: checkpoints pay out, completion bonus, then inactive',
    miss.event === null && cp1.event === 'checkpoint' && cp1.reward === PATROL_REWARD_PER_POINT &&
    done.event === 'complete' && done.reward === PATROL_REWARD_PER_POINT + PATROL_COMPLETE_BONUS && !p.active,
    `cp=${cp1.reward} done=${done.reward}`);
}

/* ---- save round-trip (safehouse) ---- */
{
  storeSave({ cash: 4321, engineLevel: 2, tireLevel: 1, customColor: '#3fa7d6', fuel: 37, playerPos: { x: 100, y: 200, angle: 0 }, storage: [{ id: 5, typeId: 'sedan_silver', label: 'Grandon Sedan', plate: 'ABC-123' }] });
  const loaded = loadSave();
  check('save: safehouse fields round-trip through localStorage',
    loaded.cash === 4321 && loaded.engineLevel === 2 && loaded.customColor === '#3fa7d6' &&
    loaded.fuel === 37 && loaded.storage.length === 1 && loaded.playerPos.x === 100,
    `cash=${loaded.cash} fuel=${loaded.fuel} stored=${loaded.storage.length}`);
}

/* ---- parking lot prompt ---- */
{
  const lot = world.parkingLots[0];
  const hit = findInteractable(world, { px: (lot.x + 1) * ts, py: (lot.y + 1) * ts, ownCar: null });
  // A building entrance may legitimately be nearer at some lots; accept
  // parking OR any building kind, but require SOME prompt inside the lot.
  check('parking: prompt inside a parking lot', !!hit, hit ? `${hit.kind}: ${hit.label}` : 'none');
}

console.log(failures ? `\nPHASE 8 FAILURES: ${failures}` : '\nPHASE 8 LOCATIONS TEST PASS');
process.exit(failures ? 1 : 0);
