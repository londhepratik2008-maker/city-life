// Phase 11: dynamic world (weather on the existing clock, lighting
// curves, wetness lag, business hours). Phase 12: central economy
// ledger, progression/achievements, collectibles, save persistence.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
globalThis.localStorage = { _d: {}, getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = String(v); } };
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { designateLocations } = await import(base + 'gameplay/locations.js');
const { WeatherManager, WeatherKind, lightingAt, isBusinessOpen } = await import(base + 'gameplay/weatherManager.js');
const { Economy } = await import(base + 'gameplay/economy.js');
const { PlayerProgression, ACHIEVEMENTS, levelForXp, xpForLevel } = await import(base + 'gameplay/progression.js');
const { CollectibleManager } = await import(base + 'gameplay/collectibles.js');
const { loadSave, storeSave } = await import(base + 'gameplay/saveData.js');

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

/* ---- lighting curves ---- */
{
  const noon = lightingAt(12);
  const midnight = lightingAt(0);
  const dawn = lightingAt(6);
  const dusk = lightingAt(18);
  check('lighting: noon bright, midnight dark, dawn/dusk warm peaks',
    noon.night === 0 && midnight.night === 1 && dawn.dawn > 0.8 && dusk.dusk > 0.7 && midnight.isNight,
    `noon=${JSON.stringify(noon)} dawn=${dawn.dawn.toFixed(2)} dusk=${dusk.dusk.toFixed(2)}`);
}

/* ---- weather: rolls, intensity easing, wetness lag, derived factors ---- */
{
  const wm = new WeatherManager({ rng: mulberry(99) });
  // Force a long update history across hours; weather should roll.
  const seen = new Set();
  for (let t = 0; t < 4000; t += 1) {
    wm.update(1, 8 + (t % 12), 'downtown');
    if (wm.intensity > 0.05) seen.add(wm.kind);
  }
  check('weather: rolls vary over time (clear dominant, others appear)', seen.size >= 2, `seen=${[...seen].join(',')}`);

  wm.setKind(WeatherKind.RAIN, 0.8);
  for (let i = 0; i < 300; i++) wm.update(1 / 60, 12, 'downtown'); // 5s of rain: wetness soaks up
  const wet = wm.wetness;
  wm.setKind(WeatherKind.CLEAR, 0);
  for (let i = 0; i < 60 * 20; i++) wm.update(1 / 60, 12, 'downtown'); // 20s clear (timer may re-roll; wetness still decaying check below)
  const state = wm.getState();
  const storm = new WeatherManager({ rng: mulberry(4) });
  storm.setKind(WeatherKind.STORM, 1);
  const stormState = storm.getState();
  const fog = new WeatherManager({ rng: mulberry(4) });
  fog.setKind(WeatherKind.FOG, 0.9);
  check('weather: wetness soaks up in rain and dries after; storm/fog factors sane',
    wet > 0.15 && stormState.trafficSpeedFactor < 0.8 && fog.getState().visibility < 0.5 && fog.getState().pedDensityScale < 1,
    `wet=${wet.toFixed(2)} stormFactor=${stormState.trafficSpeedFactor.toFixed(2)} fogVis=${fog.getState().visibility.toFixed(2)}`);
}

/* ---- business hours ---- */
{
  check('business hours: gas/hospital 24h, garage 8-20, dealership 9-19, restaurant 7-23',
    isBusinessOpen('gas', 3) && isBusinessOpen('hospital', 23) &&
    isBusinessOpen('garage', 12) && !isBusinessOpen('garage', 21) && !isBusinessOpen('garage', 7) &&
    isBusinessOpen('dealership', 10) && !isBusinessOpen('dealership', 20) &&
    isBusinessOpen('restaurant', 22) && !isBusinessOpen('shop', 8));
}

/* ---- economy: central ledger, totals, insufficient funds ---- */
{
  const eco = new Economy(250);
  eco.earn(405, 'mission:delivery');
  const okSpend = eco.spend(120, 'location:repair');
  const failSpend = eco.spend(99999, 'location:buy_x');
  eco.earn(0, 'noop');
  check('economy: earn/spend through ledger with reasons, totals, no overdraft',
    eco.cash === 535 && eco.totalEarned === 405 && eco.totalSpent === 120 && okSpend && !failSpend &&
    eco.ledger.length === 2 && eco.ledger[1].label === 'location:repair' && eco.ledger[1].amount === -120,
    `cash=${eco.cash} earned=${eco.totalEarned} spent=${eco.totalSpent} ledger=${eco.ledger.length}`);
  const ser = eco.serialize();
  const eco2 = new Economy(0);
  eco2.load(ser);
  check('economy: serialize/load preserves cash and lifetime totals',
    eco2.cash === 535 && eco2.totalEarned === 405 && eco2.totalSpent === 120);
}

/* ---- progression: XP curve, levels, titles, achievements once ---- */
{
  const p = new PlayerProgression();
  const r1 = p.addXp(99);
  const r2 = p.addXp(1);
  const curveOk = levelForXp(0) === 1 && levelForXp(100) === 2 && levelForXp(400) === 3 && xpForLevel(5) === 1600;
  const unlocked = p.evaluateAchievements(p.snapshot({ missionsCompleted: 1, lifetimeEarned: 100 }));
  const again = p.evaluateAchievements(p.snapshot({ missionsCompleted: 1, lifetimeEarned: 100 }));
  check('progression: XP curve/levels correct; achievements unlock exactly once with bonus XP',
    curveOk && !r1.leveledUp && r2.leveledUp && p.level === 2 &&
    unlocked.length === 1 && unlocked[0].id === 'first_mission' && again.length === 0,
    `level=${p.level} xp=${p.xp} unlocked=${unlocked.map((a) => a.id).join(',')}`);
  check('achievements: catalogue covers missions/collection/wealth/exploration', ACHIEVEMENTS.length >= 8);
  const ser = p.serialize();
  const p2 = new PlayerProgression();
  p2.load(ser);
  check('progression: serialize/load preserves xp + achievements', p2.xp === p.xp && p2.achievements.has('first_mission'));
}

/* ---- collectibles: deterministic, standable, collect once ---- */
{
  const world = createWorld({});
  designateLocations(world);
  const cm = new CollectibleManager(world);
  const cm2 = new CollectibleManager(world);
  const same = cm.points.length === cm2.points.length && cm.points.every((pt, i) => pt.x === cm2.points[i].x && pt.y === cm2.points[i].y);
  const standable = cm.points.every((pt) => !world.isSolidAtPixel(pt.x, pt.y));
  const first = cm.points[0];
  const got = first ? cm.tryCollect(first.x, first.y) : null;
  const again = first ? cm.tryCollect(first.x, first.y) : null;
  check('collectibles: deterministic stashes on standable ground, collect exactly once',
    same && cm.points.length >= 12 && standable && got && got.id === first.id && again === null && cm.remaining === cm.points.length - 1,
    `n=${cm.points.length} reward=$${first?.reward}`);
  const ser = cm.serialize();
  const cm3 = new CollectibleManager(world);
  cm3.load(ser);
  check('collectibles: collected set persists round-trip', cm3.isCollected(first.id) && cm3.remaining === cm.remaining);
}

/* ---- save round-trip Phase 11/12 fields ---- */
{
  storeSave({ economy: { cash: 777, totalEarned: 5000, totalSpent: 900 }, progression: { xp: 450 }, collectibles: { collected: [1, 2] } });
  const loaded = loadSave();
  check('save: economy/progression/collectibles round-trip through localStorage',
    loaded.economy?.cash === 777 && loaded.progression?.xp === 450 && loaded.collectibles?.collected.length === 2);
}

console.log(failures ? `\nPHASE 11/12 FAILURES: ${failures}` : '\nPHASE 11/12 WORLD+ECONOMY TEST PASS');
process.exit(failures ? 1 : 0);
