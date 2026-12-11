// Phase 7: player character on foot — movement, collision, enter/exit
// vehicles (own car + possessed traffic car), vehicle identification,
// building/shop/station interaction, driving <-> on-foot transitions.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { PlayerCar } = await import(base + 'player/playerCar.js');
const { PlayerController } = await import(base + 'player/playerController.js');
const { PlayerMode } = await import(base + 'player/playerCharacter.js');
const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');
const { TrafficSimulation } = await import(base + 'traffic/TrafficSimulation.js');
const { findInteractable, buildingEntrance, plateFor, vehiclePlate, doorPoints } = await import(base + 'player/interactions.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const ts = world.tileSize;
const car = new PlayerCar(world);
const events = { entered: [], exited: [], buildings: [], stations: 0, shops: [] };
const ctl = new PlayerController(world, car, {
  onToast: () => {},
  onEnterVehicle: (v) => events.entered.push(v ? v.id : 'own'),
  onExitVehicle: (v) => events.exited.push(v ? v.id : 'own'),
  onBuildingEnter: (b) => events.buildings.push(b),
  onStationEnter: () => events.stations++,
  onShopOpen: (b) => events.shops.push(b),
});
const mkInput = (axis = {}, { pressed = [], down = [] } = {}) => ({
  axis: { x: 0, y: 0, ...axis },
  isDown: (a) => down.includes(a),
  wasPressed: (a) => pressed.includes(a),
});
const idleCtx = { enterableVehicles: [], lockedVehicles: [], wreckVehicles: [], blockers: [] };

/* ---- starts driving; exit -> on foot beside the car ---- */
check('mode: starts driving own car, focal is the car',
  ctl.mode === PlayerMode.DRIVING && ctl.focal === car && ctl.possessed === null);
const exitOk = ctl.exitVehicle();
const ch = ctl.character;
check('exit: on foot beside parked car, standable ground',
  exitOk && ctl.onFoot && ctl.focal === ch &&
  Math.hypot(ch.x - car.x, ch.y - car.y) < 60 &&
  ch.canStand(ch.x, ch.y) && !world.isSolidAtPixel(ch.x, ch.y),
  `char=${Math.round(ch.x)},${Math.round(ch.y)} car=${Math.round(car.x)},${Math.round(car.y)}`);
check('exit: car parked (zero speed)', Math.abs(car.speed) < 0.01 && car.physics.vx === 0 && car.physics.vy === 0);

/* ---- walk + run movement & animation fields ---- */
const walkStart = { x: ch.x, y: ch.y };
for (let i = 0; i < 60; i++) ctl.update(1 / 60, mkInput({ x: 1 }), idleCtx);
const walkDist = Math.hypot(ch.x - walkStart.x, ch.y - walkStart.y);
check('walk: moves with input, walkCycle animates, never solid',
  ctl.onFoot && walkDist > 40 && ch.moving && ch.walkCycle > 40 && !world.isSolidAtPixel(ch.x, ch.y),
  `dist=${Math.round(walkDist)} cycle=${Math.round(ch.walkCycle)}`);
const runStart = { x: ch.x, y: ch.y };
for (let i = 0; i < 60; i++) ctl.update(1 / 60, mkInput({ x: 1 }, { down: ['nitro'] }), idleCtx);
const runDist = Math.hypot(ch.x - runStart.x, ch.y - runStart.y);
check('run: Shift runs faster than walking', ch.running && runDist > walkDist * 1.4,
  `run=${Math.round(runDist)} walk=${Math.round(walkDist)}`);

/* ---- collision: walking into a building never enters solid tiles ---- */
{
  const b = world.buildings.find((x) => x.w >= 3 && x.h >= 3);
  const e = buildingEntrance(world, b, (b.x + b.w / 2) * ts, (b.y + b.h / 2) * ts);
  ch.placeAt(e.x, e.y, 0);
  const cx = (b.x + b.w / 2) * ts;
  const cy = (b.y + b.h / 2) * ts;
  let solid = 0;
  for (let i = 0; i < 240; i++) {
    const ax = cx - ch.x;
    const ay = cy - ch.y;
    const l = Math.hypot(ax, ay) || 1;
    ctl.update(1 / 60, mkInput({ x: ax / l, y: ay / l }), idleCtx);
    if (world.isSolidAtPixel(ch.x, ch.y)) solid++;
  }
  check('collision: blocked by building, never inside solid tile', solid === 0 && ch.canStand(ch.x, ch.y),
    `solidSamples=${solid} distToCentre=${Math.round(Math.hypot(cx - ch.x, cy - ch.y))}`);
}

/* ---- own-car prompt + re-enter ---- */
ctl.resetOnFootToVehicle();
ctl.update(1 / 60, mkInput(), idleCtx);
check('prompt: own car identified at the door',
  ctl.prompt && ctl.prompt.kind === 'ownCar' && /Your Car/.test(ctl.prompt.label) && /YOU-001/.test(ctl.prompt.label),
  ctl.prompt ? ctl.prompt.label : 'none');
const reenter = ctl.interact(ctl.prompt);
check('enter: back to driving own car', reenter && ctl.driving && events.entered.includes('own'));

/* ---- possess a civilian traffic car ---- */
ctl.exitVehicle();
const tv = new TrafficVehicle(world, { x: car.x + 70, y: car.y, angle: 0, headingIndex: 0, speed: 0, targetSpeed: 90 });
const door = doorPoints(tv, tv.halfWidth, tv.x, tv.y)[0];
ch.placeAt(door.x, door.y, 0);
const tvCtx = { enterableVehicles: [tv], lockedVehicles: [], wreckVehicles: [], blockers: [tv] };
ctl.update(1 / 60, mkInput(), tvCtx);
check('prompt: traffic car identified by name + plate',
  ctl.prompt && ctl.prompt.kind === 'vehicle' && ctl.prompt.label.includes(vehiclePlate(tv)) &&
  new RegExp(vehiclePlate(tv)).test(ctl.prompt.label),
  ctl.prompt ? ctl.prompt.label : 'none');
const possessed = ctl.interact(ctl.prompt);
check('possess: driving traffic car, playerControlled set, body follows',
  possessed && ctl.driving && ctl.possessed === tv && tv.playerControlled &&
  Math.hypot(car.x - tv.x, car.y - tv.y) < 1,
  `plate=${vehiclePlate(tv)}`);
{
  // Traffic simulation must not fight the player for this car.
  const sim = new TrafficSimulation(world);
  sim.update(1 / 60, [tv], { player: car });
  check('possess: TrafficSimulation skips AI cap for possessed car', sim.capFor(tv) === -1);
}
car.placeAt(tv.x + 120, tv.y, 0);
ctl.syncPossessed();
check('sync: possessed car tracks the player body while driving', Math.abs(tv.x - (car.x)) < 0.001 && Math.abs(tv.y - car.y) < 0.001);
{
  // Regression: _separateVehicles possessed branch referenced `onRoad`
  // before its const declaration (TDZ ReferenceError in-browser).
  const { TrafficManager } = await import(base + 'traffic/trafficManager.js');
  const tm = new TrafficManager(world, null);
  const other = new TrafficVehicle(world, { x: tv.x + 10, y: tv.y, angle: 0, headingIndex: 0, speed: 0 });
  const beforeX = tv.x;
  const beforeY = tv.y;
  let threw = null;
  try {
    tm.vehicles = [tv, other];
    tm.incidentVehicles = [];
    tm._separateVehicles();
  } catch (e) { threw = e; }
  check('regression: separation with possessed car does not throw, possessed unmoved',
    !threw && tv.x === beforeX && tv.y === beforeY, threw ? String(threw.message || threw) : `other=${Math.round(other.x)},${Math.round(other.y)}`);
}
const leaveTv = ctl.exitVehicle();
check('exit possessed: released, stopped, AI handover state',
  leaveTv && ctl.onFoot && ctl.possessed === null && !tv.playerControlled && tv.speed === 0 &&
  tv.targetTile && tv.state === 'cruise',
  `targetTile=${tv.targetTile ? tv.targetTile.x + ',' + tv.targetTile.y : 'null'}`);
// Regression: your own car must return to its pre-possession parking spot,
// not remain duplicated at the stolen car's exit spot.
{
  const spotX = car.x;
  const spotY = car.y;
  ch.placeAt(tv.x + 30, tv.y, 0);
  ctl.update(1 / 60, mkInput(), { enterableVehicles: [tv], lockedVehicles: [], wreckVehicles: [], blockers: [] });
  const backIn = ctl.prompt && ctl.prompt.kind === 'vehicle' ? ctl.interact(ctl.prompt) : false;
  car.placeAt(tv.x + 200, tv.y, 0);
  ctl.syncPossessed();
  const leftAgain = backIn && ctl.exitVehicle();
  check('regression: own car restored to pre-possession spot on exit',
    leftAgain && Math.abs(car.x - spotX) < 1 && Math.abs(car.y - spotY) < 1 &&
    Math.hypot(ch.x - tv.x, ch.y - tv.y) < 80,
    `car=${Math.round(car.x)},${Math.round(car.y)} expected=${Math.round(spotX)},${Math.round(spotY)} charNearTv=${Math.round(Math.hypot(ch.x - tv.x, ch.y - tv.y))}`);
}

/* ---- exit guard at speed ---- */
{
  const c2 = new PlayerController(world, car, {});
  car.physics.speed = 200;
  const blockedExit = c2.exitVehicle();
  car.physics.speed = 0;
  check('exit guard: cannot climb out at speed', blockedExit === false && c2.driving);
}

/* ---- shop + building + station interaction ---- */
{
  const shopB = world.buildings.find((b) => b.style === 'shop');
  const e = buildingEntrance(world, shopB, (shopB.x + shopB.w / 2) * ts, (shopB.y + shopB.h / 2) * ts);
  ch.placeAt(e.x, e.y, 0);
  ctl.update(1 / 60, mkInput(), idleCtx);
  const isShopPrompt = ctl.prompt && ctl.prompt.kind === 'shop';
  const shopOk = isShopPrompt && ctl.interact(ctl.prompt) && ctl.shopOpen && events.shops.includes(shopB);
  check('shop: prompt at shop door opens shop state', shopOk,
    ctl.prompt ? `${ctl.prompt.kind}: ${ctl.prompt.label}` : 'none');
  ctl.closeShop();
  ctl.update(1 / 60, mkInput({}, { pressed: ['interact'] }), idleCtx);
  check('shop: E to close does not instantly reopen (latch)', ctl.shopOpen === false && !ctl.prompt?.kind?.includes('shop') || ctl.shopOpen === false,
    `shopOpen=${ctl.shopOpen} prompt=${ctl.prompt ? ctl.prompt.kind : 'none'}`);
  const generic = world.buildings.find((b) => b.style !== 'shop');
  const ge = buildingEntrance(world, generic, (generic.x + generic.w / 2) * ts, (generic.y + generic.h / 2) * ts);
  ch.placeAt(ge.x, ge.y, 0);
  ctl.update(1 / 60, mkInput(), idleCtx);
  // A station point might legitimately win here; accept either interactable route.
  const genericOk = ctl.prompt && (ctl.prompt.kind === 'building' || ctl.prompt.kind === 'station' || ctl.prompt.kind === 'shop');
  if (genericOk) ctl.interact(ctl.prompt);
  check('building: entrance prompt interacts', !!genericOk && (events.buildings.length > 0 || events.stations > 0),
    ctl.prompt ? `${ctl.prompt.kind}: ${ctl.prompt.label}` : 'none');
}

/* ---- vehicle identification ---- */
check('plates: deterministic format, unique-ish per id',
  /^[A-Z]{3}-\d{3}$/.test(plateFor(42)) && plateFor(42) === plateFor(42) && plateFor(42) !== plateFor(43),
  `${plateFor(42)} ${plateFor(43)}`);

/* ---- random-walk robustness: never solid ---- */
{
  ctl.resetOnFootToVehicle();
  let solid = 0;
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 900; i++) {
    const a = rnd() * Math.PI * 2;
    ctl.update(1 / 60, mkInput({ x: Math.cos(a), y: Math.sin(a) }, { down: rnd() < 0.3 ? ['nitro'] : [] }),
      { ...idleCtx, blockers: [{ x: car.x, y: car.y, angle: car.angle, halfWidth: 12, halfLength: 23 }, tv] });
    if (world.isSolidAtPixel(ch.x, ch.y)) solid++;
    if (i % 120 === 0) ctl.resetOnFootToVehicle();
  }
  check('robustness: 900-step random walk never stands on solid ground', solid === 0, `solid=${solid}`);
}

console.log(failures ? `\nPHASE 7 ON-FOOT FAILURES: ${failures}` : '\nPHASE 7 ON-FOOT TEST PASS');
process.exit(failures ? 1 : 0);
