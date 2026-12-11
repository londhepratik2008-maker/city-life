// Phase 10: vehicle ownership registry — purchases (catalogue-referenced,
// never duplicated), multiple vehicles, active selection, identification,
// per-vehicle damage/fuel/paint/upgrades/odometer, unlocks, sell values,
// legacy-save migration.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { PlayerCar } = await import(base + 'player/playerCar.js');
const { VehicleOwnershipManager, isKnownTypeId } = await import(base + 'gameplay/vehicleOwnership.js');
const { DEALER_MODELS } = await import(base + 'gameplay/locations.js');
const { GROUND_TYPES } = await import(base + 'traffic/vehicleCatalog.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const car = new PlayerCar(world);

/* ---- own-car record always exists; catalogue is the single source ---- */
{
  const own = new VehicleOwnershipManager();
  const rec = own.ownRecord();
  check('registry: own car auto-created, active by default, catalogue known',
    rec.kind === 'own' && rec.plate === 'YOU-001' && own.active().id === rec.id &&
    DEALER_MODELS.every((m) => GROUND_TYPES[m.typeId]),
    `own=${rec.label} ${rec.plate} dealerModels=${DEALER_MODELS.length}`);
}

/* ---- purchases: unique plates/VINs, referenced catalogue types ---- */
{
  const reg = new VehicleOwnershipManager();
  const a = reg.add({ typeId: 'sedan_silver', label: 'Grandon Sedan', kind: 'traffic' });
  const b = reg.add({ typeId: 'sport_red', label: 'Velocity Sport', kind: 'traffic' });
  const bad = reg.add({ typeId: 'not_a_real_car', kind: 'traffic' });
  check('purchase: records created with unique plate+VIN; unknown typeId rejected',
    a && b && bad === null && a.plate !== b.plate && a.vin !== b.vin && isKnownTypeId(a.typeId),
    `${a.plate}/${a.vin} ${b.plate}/${b.vin}`);
}

/* ---- active selection + apply/capture round-trip ---- */
{
  const reg = new VehicleOwnershipManager();
  const rec = reg.add({ typeId: 'pickup_teal', label: 'Hauler Pickup', kind: 'traffic', upgrades: { engine: 2, tires: 1, nitro: 3 }, customColor: '#3fa7d6', fuel: 42, damage: 17 });
  reg.setActive(rec.id);
  const baseMax = car.physics.cfg.engine.maxSpeed; // note: applyUpgrades re-derives from CONFIG
  reg.applyToPlayerCar(rec, car);
  const applied = car.engineLevel === 2 && car.tireLevel === 1 && car.nitroLevel === 3 &&
    car.customColor === '#3fa7d6' && car.fuel === 42 && car.physics.cfg.engine.maxSpeed > 410;
  // Drive it: change setup/damage, capture back.
  car.engineLevel = 3;
  car.customColor = '#e8c832';
  car.fuel = 30;
  reg.captureFromPlayerCar(rec, car, 55, 1234);
  check('active+capture: setup applies to body and captures back (upgrades/paint/fuel/damage/odometer)',
    applied && rec.upgrades.engine === 3 && rec.upgrades.nitro === 3 && rec.customColor === '#e8c832' &&
    rec.fuel === 30 && rec.damage === 55 && rec.odometer === 1234,
    `engineCfg=${Math.round(car.physics.cfg.engine.maxSpeed)} base=${Math.round(baseMax)}`);
  // Reset body to stock for later checks.
  car.engineLevel = 0; car.tireLevel = 0; car.nitroLevel = 0; car.customColor = null; car.applyUpgrades();
}

/* ---- nitro capacity scales with per-vehicle nitro level ---- */
{
  car.nitroLevel = 2;
  car._nitroAmount = 10;
  const changed = car.refillNitro();
  check('nitro upgrade: tank capacity +25%/level, refill fills the bigger tank',
    changed && car._nitroAmount === 150 && car.nitroCapacity === 150 && car.nitroFraction === 1,
    `amount=${car._nitroAmount}`);
  car._nitroAmount = 75;
  const frac = car.nitroFraction;
  car.nitroLevel = 0;
  check('nitro upgrade: HUD fraction follows effective capacity', Math.abs(frac - 0.5) < 1e-9, `frac=${frac}`);
}

/* ---- sell pricing by model + damage; own car unsellable ---- */
{
  const reg = new VehicleOwnershipManager();
  const pristine = reg.add({ typeId: 'sedan_silver', label: 'Grandon Sedan', kind: 'traffic', damage: 0 });
  const wreck = reg.add({ typeId: 'sedan_silver', label: 'Grandon Sedan', kind: 'traffic', damage: 80 });
  check('sell: full price pristine, discounted wreck, own car priceless',
    reg.sellPrice(pristine) === 650 && reg.sellPrice(wreck) < reg.sellPrice(pristine) && reg.sellPrice(wreck) >= 130 &&
    reg.sellPrice(reg.ownRecord()) === 0,
    `pristine=$${reg.sellPrice(pristine)} wreck=$${reg.sellPrice(wreck)}`);
}

/* ---- unlock tiers on dealership models ---- */
{
  const ok = DEALER_MODELS.every((m) => Number.isFinite(m.unlockAt) && m.unlockAt >= 0 && m.price > 0);
  const sorted = [...DEALER_MODELS].sort((a, b) => a.unlockAt - b.unlockAt).map((m) => `${m.typeId}@${m.unlockAt}`).join(',');
  check('unlocks: every dealer model has a mission-completion unlock tier', ok, sorted);
}

/* ---- legacy migration + serialize round-trip ---- */
{
  const legacy = [
    { id: 7, typeId: 'player_car', label: 'Your Car', plate: 'YOU-001', kind: 'own', engineLevel: 2, tireLevel: 1, customColor: '#b565d8', fuel: 66, damage: 12 },
    { id: 9, typeId: 'van_white', label: 'Van White', plate: 'OLD-123', kind: 'traffic', engineLevel: 1 },
    { id: 10, typeId: 'bogus_type', kind: 'traffic' },
  ];
  const reg = new VehicleOwnershipManager();
  reg.load(legacy);
  const own = reg.ownRecord();
  const van = reg.get(9);
  const round = new VehicleOwnershipManager();
  round.load(reg.serialize());
  check('migration: flat legacy upgrades -> per-vehicle upgrades, bogus types dropped, active survives round-trip',
    own.upgrades.engine === 2 && own.upgrades.tires === 1 && own.customColor === '#b565d8' && own.fuel === 66 &&
    van && van.upgrades.engine === 1 && reg.get(10) === null &&
    round.ownRecord().upgrades.engine === 2 && round.active().id === reg.activeId,
    `ownUp=${JSON.stringify(own.upgrades)} count=${round.count}`);
}

/* ---- remove falls back to own car as active ---- */
{
  const reg = new VehicleOwnershipManager();
  const rec = reg.add({ typeId: 'sedan_black', label: 'Executive Sedan', kind: 'traffic' });
  reg.setActive(rec.id);
  reg.remove(rec.id);
  check('remove: selling/removing the active vehicle falls back to own car',
    reg.active().kind === 'own' && reg.count === 1);
}

/* ---- parked owned vehicles are skipped by traffic AI ---- */
{
  const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');
  const { TrafficSimulation } = await import(base + 'traffic/TrafficSimulation.js');
  const v = new TrafficVehicle(world, { x: world.spawn.x + 200, y: world.spawn.y, angle: 0, headingIndex: 0, speed: 0 });
  v._parkedOwned = true;
  v._storageId = 42;
  const sim = new TrafficSimulation(world);
  sim.update(1 / 60, [v], { player: { x: world.spawn.x, y: world.spawn.y } });
  const parkedOk = sim.aiFor(v) === null && v.speed === 0;
  v.resetForSpawn(world, { x: world.spawn.x, y: world.spawn.y, angle: 0, headingIndex: 0, speed: 40 });
  check('parked-owned: AI skips it (no brain attached, still parked)',
    parkedOk, `ai=${!!sim.aiFor(v)}`);
  check('parked-owned: resetForSpawn clears _parkedOwned/_storageId',
    v._parkedOwned === false && v._storageId === null && v.playerControlled === false);
}

console.log(failures ? `\nPHASE 10 FAILURES: ${failures}` : '\nPHASE 10 OWNERSHIP TEST PASS');
process.exit(failures ? 1 : 0);
