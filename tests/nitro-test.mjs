// Nitro headless test: normal vs boosted top speed, drain, regen, gating.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { PlayerCar } = await import(base + 'player/playerCar.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({ width: 208, height: 148 });
const ts = world.tileSize;
const held = new Set();
const input = { isDown: (a) => held.has(a) };
const car = new PlayerCar(world);
const startRun = () => {
  car.reset();
  car.placeAt((103 + 0.5) * ts, (112 + 0.5) * ts, 0); // south end of central road, facing north
};
const drive = (seconds) => {
  let maxSpeed = 0;
  const steps = Math.round(seconds * 60);
  for (let i = 0; i < steps; i++) {
    car.update(1 / 60, input);
    maxSpeed = Math.max(maxSpeed, car.speed);
  }
  return maxSpeed;
};

// A: accelerate only — normal top speed capped at 100 km/h (~323 px/s).
startRun();
held.clear(); held.add('accelerate');
const topNormal = drive(4);
check('normal top speed respects the 100 km/h cap', topNormal > 280 && topNormal <= 340, `top=${Math.round(topNormal)}`);
check('meter full & inactive without Shift', car.nitroAmount >= 99 && !car.nitroActive, `amount=${car.nitroAmount.toFixed(0)}`);

// B: Shift + accelerate — boost engages, drains, never exceeds the cap.
startRun();
held.clear(); held.add('accelerate'); held.add('nitro');
let sawActive = false, minAmount = 100;
let topBoost = 0;
for (let i = 0; i < 240; i++) { // 4s: drains 100 at 34/s in ~2.9s
  car.update(1 / 60, input);
  if (car.nitroActive) sawActive = true;
  minAmount = Math.min(minAmount, car.nitroAmount);
  topBoost = Math.max(topBoost, car.speed);
}
check('nitro engages with Shift+accelerate', sawActive);
check('nitro drains to empty', minAmount <= 0.01 && car.nitroAmount < 15, `min=${minAmount.toFixed(1)} end=${car.nitroAmount.toFixed(1)}`);
check('boosted top speed also respects the cap', topBoost <= 340, `top=${Math.round(topBoost)} vs normal ${Math.round(topNormal)}`);

// C: release Shift — meter regens after delay (accelerate only keeps rolling).
held.delete('nitro');
const amountAtRelease = car.nitroAmount;
drive(3);
check('meter regens after release', car.nitroAmount > amountAtRelease + 5, `amount=${car.nitroAmount.toFixed(0)}`);

// D: Shift without accelerate — no boost, no drain.
startRun();
held.clear(); held.add('nitro');
drive(1);
check('Shift alone does not boost or drain', !car.nitroActive && car.nitroAmount >= 99, `amount=${car.nitroAmount.toFixed(0)} active=${car.nitroActive}`);

console.log(failures === 0 ? '\nNITRO TEST PASS' : `\nNITRO TEST FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
