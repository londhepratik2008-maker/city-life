// Highway cheat: typing 'highway' must spawn a vehicle on a road near the
// player, anywhere on the map, and must not spawn inside a solid tile.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TileType } = await import(base + 'world/tileTypes.js');
const { TrafficManager } = await import(base + 'traffic/trafficManager.js');
const { InputManager } = await import(base + 'input/inputManager.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
const ts = world.tileSize;
const camera = { x: 0, y: 0, width: 1280, height: 720, zoom: 1 };

// Typed cheat fires exactly once when 'highway' is typed.
const type = (im, text) => {
  for (const ch of text) {
    im._onKeyDown({ code: 'Key' + ch.toUpperCase(), key: ch, repeat: false, preventDefault() {} });
    im._onKeyUp({ code: 'Key' + ch.toUpperCase(), key: ch, preventDefault() {} });
  }
};
const im = new InputManager();
type(im, 'hig');
check('highway: partial word does not fire', im.checkHighwayCheat() === false);
type(im, 'hway');
check('highway: full word fires', im.checkHighwayCheat() === true);
check('highway: fires only once', im.checkHighwayCheat() === false);

// Spawn near the player at several spots across the map.
const traffic = new TrafficManager(world, null);
traffic.setCamera?.(camera);
camera.x = world.spawn.x;
camera.y = world.spawn.y;
traffic.update(1 / 60, camera, { x: world.spawn.x, y: world.spawn.y, angle: 0, speed: 0 });

const spots = [
  { x: world.spawn.x, y: world.spawn.y },
  { x: ts * 50, y: ts * 40 },
  { x: ts * 120, y: ts * 90 },
  { x: ts * 170, y: ts * 30 },
];
let spawnedOk = 0;
for (const p of spots) {
  camera.x = p.x;
  camera.y = p.y;
  const before = traffic.vehicles.length;
  const v = traffic.cheatSpawnNearPlayer(p);
  const after = traffic.vehicles.length;
  const onRoad = v ? world.tileAt(Math.floor(v.x / ts), Math.floor(v.y / ts)) === TileType.ROAD : false;
  const solid = v ? world.isSolidAtPixel(v.x, v.y) : true;
  const near = v ? Math.hypot(v.x - p.x, v.y - p.y) : Infinity;
  check(`spawn near (${Math.round(p.x / ts)},${Math.round(p.y / ts)}): vehicle placed on road`,
    !!v && after > before && onRoad && !solid && near < ts * 25,
    `near=${near.toFixed(0)}px onRoad=${onRoad} solid=${solid}`);
  if (v) spawnedOk++;
}
check('all spawn attempts succeeded', spawnedOk === spots.length, `${spawnedOk}/${spots.length}`);

console.log(failures === 0 ? '\nHIGHWAY CHEAT TEST PASS' : `\nHIGHWAY CHEAT TEST FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
