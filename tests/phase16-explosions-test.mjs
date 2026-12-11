// Phase 16: car blast system — damage thresholds (flames >=65,
// detonation at 100), splash falloff, explosion animation lifecycle,
// wreck flags on pool reuse.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TrafficVehicle } = await import(base + 'traffic/trafficVehicle.js');
const { EffectsManager } = await import(base + 'effects/effectsManager.js');
const { blastDamageAt, shouldExplode, isBurning, BLAST_RADIUS, FIRE_DAMAGE_THRESHOLD } = await import(base + 'effects/explosions.js');
const { EXPLOSION_SETS } = await import(base + 'effects/explosionAtlas.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});

/* ---- atlas data sanity ---- */
{
  const sets = Object.keys(EXPLOSION_SETS);
  const frames = sets.reduce((n, s) => n + EXPLOSION_SETS[s].length, 0);
  check('atlas: explosion frame sets generated from the fx atlas JSON',
    sets.length >= 5 && frames >= 150 && sets.every((s) => EXPLOSION_SETS[s].every((f) => f.length === 8)),
    `sets=${sets.join(',')} frames=${frames}`);
}

/* ---- thresholds ---- */
{
  check('thresholds: flames at 65, detonation only at 100 and only once',
    FIRE_DAMAGE_THRESHOLD === 65 &&
    !isBurning({ damage: 64 }) && isBurning({ damage: 65 }) &&
    !shouldExplode({ damage: 99 }) && shouldExplode({ damage: 100 }) &&
    !shouldExplode({ damage: 100, _exploded: true }));
}

/* ---- splash falloff ---- */
{
  const at0 = blastDamageAt(0);
  const atMid = blastDamageAt(BLAST_RADIUS / 2);
  const atEdge = blastDamageAt(BLAST_RADIUS - 1);
  const beyond = blastDamageAt(BLAST_RADIUS + 10);
  check('splash: damage falls off with distance and ends at blast radius',
    at0 > atMid && atMid > atEdge && atEdge > 0 && beyond === 0,
    `0m=${at0} mid=${atMid} edge=${atEdge}`);
}

/* ---- effects lifecycle: explosion anim + flames (headless, no atlas) ---- */
{
  const fx = new EffectsManager(world, null);
  fx.spawnExplosion(1000, 1000);
  const spawned = fx.explosions.length === 1 && fx.sparks.length > 0;
  fx.update(0.5, null, [{ x: 1000, y: 1000, damage: 80 }]);
  const mid = fx.explosions.length === 1;
  fx.update(0.5, null, []); // total 1.0s > 0.85s duration
  check('effects: explosion spawns sparks, lives its duration, then expires',
    spawned && mid && fx.explosions.length === 0,
    `explosions=${fx.explosions.length} sparks=${fx.sparks.length}`);
  for (let i = 0; i < 12; i++) fx.update(0.016, null, [{ x: 500, y: 500, damage: 90 }]);
  const flames = fx.flames.length;
  fx.reset();
  check('effects: burning vehicles emit flame particles; reset clears all',
    flames > 0 && fx.flames.length === 0 && fx.explosions.length === 0);
}

/* ---- pool reuse clears detonation state ---- */
{
  const v = new TrafficVehicle(world, { x: world.spawn.x, y: world.spawn.y, angle: 0, headingIndex: 0, speed: 0 });
  v._exploded = true;
  v.hazards = true;
  v.resetForSpawn(world, { x: world.spawn.x, y: world.spawn.y, angle: 0, headingIndex: 0, speed: 40 });
  check('wrecks: resetForSpawn clears _exploded/hazards so recycled cars can burn again',
    v._exploded === false && v.hazards === false && v.damage === 0);
}

console.log(failures ? `\nPHASE 16 FAILURES: ${failures}` : '\nPHASE 16 EXPLOSIONS TEST PASS');
process.exit(failures ? 1 : 0);
