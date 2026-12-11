// Phase 9: modular mission framework — templates, dynamic generator
// (constraints, progression gating, anti-repetition, validation,
// optional-provider fallback), objective runner, story sequence,
// random events, persistence.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
globalThis.localStorage = { _d: {}, getItem(k) { return this._d[k] ?? null; }, setItem(k, v) { this._d[k] = String(v); } };
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { designateLocations } = await import(base + 'gameplay/locations.js');
const { Economy } = await import(base + 'gameplay/economy.js');
const { MissionManager } = await import(base + 'gameplay/missionManager.js');
const { MissionSystem } = await import(base + 'gameplay/missionSystem.js');
const { DynamicMissionGenerator, validateMissionDraft } = await import(base + 'gameplay/missionGenerator.js');
const { MISSION_TEMPLATES, MissionCategory, makeHelpers } = await import(base + 'gameplay/missionTemplates.js');
const { STORY_CHAPTERS } = await import(base + 'gameplay/storyMissions.js');
const { loadSave, storeSave } = await import(base + 'gameplay/saveData.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

// Seeded RNG (mulberry32) for deterministic generation tests.
function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const world = createWorld({});
designateLocations(world);
const player = { x: world.spawn.x, y: world.spawn.y, fuel: 50 };
const baseCtx = (over = {}) => ({
  player: { x: player.x, y: player.y }, driving: true, districtKey: 'downtown',
  hour: 12, wantedLevel: 0, progressionTier: 0, completedByCategory: {}, ownedCount: 0, simTime: 100, ...over,
});

/* ---- template catalogue covers every required category ---- */
{
  const cats = new Set(MISSION_TEMPLATES.map((t) => t.category));
  const required = [MissionCategory.DELIVERY, MissionCategory.TAXI, MissionCategory.RACE,
    MissionCategory.TIMETRIAL, MissionCategory.COLLECTION, MissionCategory.EXPLORATION,
    MissionCategory.TIMED, MissionCategory.DISTRICT, MissionCategory.EVENT];
  check('templates: all mission categories present (delivery/taxi/race/timetrial/collection/exploration/timed/district/event)',
    required.every((c) => cats.has(c)) && STORY_CHAPTERS.length >= 5,
    `cats=${[...cats].join(',')} storyChapters=${STORY_CHAPTERS.length}`);
}

/* ---- generator: valid missions, progression gating, anti-repetition ---- */
{
  const gen = new DynamicMissionGenerator(world, { rng: mulberry(42) });
  const made = [];
  for (let i = 0; i < 12; i++) {
    const m = gen.generate(baseCtx({ simTime: 100 + i * 30 }));
    if (m) made.push(m);
  }
  const allValid = made.every((m) => validateMissionDraft(m, world).ok && (m.reward > 0 || m.delegate === 'legacyDelivery'));
  const tier0 = made.every((m) => {
    const t = MISSION_TEMPLATES.find((x) => x.id === m.templateId);
    return !t || (t.minTier || 0) <= 0;
  });
  check('generator: produces valid rewarded missions, tier-0 gating respected',
    made.length >= 8 && allValid && tier0, `made=${made.length} templates=${[...new Set(made.map((m) => m.templateId))].join(',')}`);

  // Anti-repetition: no template repeats within the recent window.
  const ids = made.map((m) => m.templateId);
  let repeat = false;
  const seen = new Set();
  for (const id of ids) {
    // window check: same id within previous 4 entries
  }
  for (let i = 0; i < ids.length; i++) {
    for (let j = Math.max(0, i - 4); j < i; j++) if (ids[j] === ids[i]) repeat = true;
  }
  check('generator: anti-repetition window holds', !repeat, ids.join('>'));
}

/* ---- district spots: beach/park have no road tiles under their key ---- */
{
  const h = makeHelpers(world, mulberry(77));
  const beach = h.roadSpotInDistrict('beach', player.x, player.y, 800, 2800);
  const park = h.roadSpotInDistrict('park', player.x, player.y, 800, 2800);
  const keyOf = (p) => (p ? world.locationAtPixel(p.x, p.y)?.key : null);
  check('districts: beach/park spots resolve to standable in-district ground (story soft-lock regression)',
    beach && keyOf(beach) === 'beach' && !world.isSolidAtPixel(beach.x, beach.y) &&
    park && keyOf(park) === 'park' && !world.isSolidAtPixel(park.x, park.y),
    `beach=${keyOf(beach)} park=${keyOf(park)}`);
}

/* ---- validator rejects garbage ---- */
{
  const badPoint = validateMissionDraft({ objectives: [{ kind: 'reach', x: -50, y: -50 }], reward: 100 }, world);
  // Find a solid (building/water) point:
  let solidPt = null;
  outer: for (let y = 4; y < world.height - 4 && !solidPt; y++) {
    for (let x = 4; x < world.width - 4; x++) {
      if (world.isSolidAtPixel((x + 0.5) * 32, (y + 0.5) * 32)) { solidPt = { x: (x + 0.5) * 32, y: (y + 0.5) * 32 }; break outer; }
    }
  }
  const badSolid = validateMissionDraft({ objectives: [{ kind: 'reach', ...solidPt }], reward: 100 }, world);
  const badReward = validateMissionDraft({ objectives: [{ kind: 'reach', x: player.x, y: player.y }], reward: 999999 }, world);
  check('validator: rejects out-of-bounds, solid points, absurd rewards',
    !badPoint.ok && !badSolid.ok && !badReward.ok,
    `${badPoint.reason}/${badSolid.reason}/${badReward.reason}`);
}

/* ---- optional API provider: validated, falls back on throw/garbage ---- */
{
  const good = new DynamicMissionGenerator(world, {
    rng: mulberry(7),
    provider: () => ({ category: 'event', title: 'API Drop', objectives: [{ kind: 'reach', x: player.x + 500, y: player.y, label: 'API point' }], reward: 123, timeLimit: null }),
  });
  const m1 = good.generate(baseCtx());
  const throwing = new DynamicMissionGenerator(world, {
    rng: mulberry(7),
    provider: () => { throw new Error('API down'); },
  });
  const m2 = throwing.generate(baseCtx());
  const garbage = new DynamicMissionGenerator(world, {
    rng: mulberry(7),
    provider: () => ({ objectives: [{ kind: 'reach', x: -9999, y: -9999 }], reward: 50 }),
  });
  const m3 = garbage.generate(baseCtx());
  check('provider: valid API mission used; throwing/garbage providers fall back to local templates',
    m1 && m1.templateId === 'api' && m2 && m3 && throwing.stats.providerRejected >= 1 && garbage.stats.providerRejected >= 1,
    `api=${m1?.templateId} throwFallback=${m2?.templateId} garbageFallback=${m3?.templateId}`);
}

/* ---- objective runner: reach sequence pays once, timer fails ---- */
{
  const eco = new Economy(0);
  const sys = new MissionSystem(world, eco, { rng: mulberry(3) });
  sys._idleT = 0;
  sys.storyDone = true; // skip story for this isolated runner test
  sys._activate({
    templateId: 'test_seq', category: 'exploration', title: 'Two Stops', reward: 200, timeLimit: null,
    objectives: [
      { kind: 'reach', x: player.x + 100, y: player.y, label: 'First' },
      { kind: 'reach', x: player.x + 200, y: player.y, label: 'Second' },
    ],
  }, player, sys._ctx(player, {}), 'generated');
  const p2 = { x: player.x + 100, y: player.y, fuel: 50 };
  sys.update(0.016, p2, { driving: true });
  const midCash = eco.cash;
  const p3 = { x: player.x + 200, y: player.y, fuel: 50 };
  sys.update(0.016, p3, { driving: true });
  const doneCash = eco.cash;
  sys.update(0.016, p3, { driving: true }); // no double-pay
  check('runner: sequential reach objectives advance then pay exactly once',
    midCash === 0 && doneCash === 200 && eco.cash === 200 && sys.active === null && sys.stats.completed === 1,
    `mid=${midCash} done=${doneCash}`);

  // Timer expiry fails the mission without paying.
  sys._activate({
    templateId: 'test_timed', category: 'timed', title: 'Too Slow', reward: 500, timeLimit: 1,
    objectives: [{ kind: 'reach', x: player.x + 5000, y: player.y, label: 'Far' }],
  }, player, sys._ctx(player, {}), 'generated');
  sys.update(1.5, player, { driving: true });
  check('runner: timer expiry fails mission, no payout', sys.active === null && sys.stats.failed === 1 && eco.cash === 200);
}

/* ---- fuel + ownVehicle objectives ---- */
{
  const eco = new Economy(0);
  const sys = new MissionSystem(world, eco, { rng: mulberry(5) });
  sys._activate({
    templateId: 'test_fuel', category: 'story', title: 'Fuel', reward: 50, timeLimit: null,
    objectives: [{ kind: 'fuel', minFuel: 90, label: 'Refuel' }],
  }, player, sys._ctx(player, {}), 'story');
  const thirsty = { x: player.x, y: player.y, fuel: 40 };
  sys.update(0.016, thirsty, { driving: true, ownedCount: 0 });
  const stillActive = !!sys.active;
  thirsty.fuel = 95;
  sys.update(0.016, thirsty, { driving: true, ownedCount: 0 });
  check('runner: fuel objective waits for >=90 then completes', stillActive && sys.active === null && eco.cash === 50);
}

/* ---- story sequence advances and persists ---- */
{
  const eco = new Economy(0);
  const sys = new MissionSystem(world, eco, { rng: mulberry(11) });
  sys._idleT = 0;
  const first = sys.tryStartNext(player, { driving: true, ownedCount: 0 });
  const isStory = first && first.source === 'story' && first.templateId === 'story_first_wheels';
  // Complete chapter 1 by teleporting to its reach objective.
  if (first) {
    const o = first.objectives[0];
    sys.update(0.016, { x: o.x, y: o.y, fuel: 50 }, { driving: true, ownedCount: 0 });
  }
  // Legacy must not auto-start deliveries while story is pending.
  const ecoL = new Economy(0);
  const legacyL = new MissionManager(world, ecoL, {});
  const sysL = new MissionSystem(world, ecoL, { legacy: legacyL, rng: mulberry(13) });
  sysL._idleT = 0;
  sysL.update(0.1, player, { driving: true });
  check('delegate: legacy stays idle while story chapter is pending',
    !!sysL.active && sysL.active.source === 'story' && legacyL.mission === null,
    `framework=${sysL.active?.templateId} legacyMission=${!!legacyL.mission}`);
  const saved = sys.serialize();
  const sys2 = new MissionSystem(world, new Economy(0), { rng: mulberry(11) });
  sys2.load(saved);
  check('story: chapter 1 offered first, completion advances + persists',
    isStory && sys.stats.storyCompleted === 1 && saved.storyChapter === 1 && sys2.storyChapter === 1 && !sys2.storyDone,
    `first=${first?.templateId} chapter=${saved.storyChapter}`);
}

/* ---- random events fire while idle ---- */
{
  const eco = new Economy(0);
  const sys = new MissionSystem(world, eco, { rng: mulberry(21) });
  sys.storyDone = true;
  sys._eventT = 0;
  sys._idleT = 0;
  sys.update(0.1, player, { driving: true });
  check('events: idle timer produces an event-category mission',
    !!sys.active && sys.active.category === 'event', sys.active ? sys.active.templateId : 'none');
}

/* ---- legacy delivery delegate still pays through the framework ---- */
{
  const eco = new Economy(0);
  const legacy = new MissionManager(world, eco, {});
  const sys = new MissionSystem(world, eco, { legacy, rng: mulberry(31) });
  sys._activate({
    templateId: 'delivery_classic', category: 'delivery', title: 'Courier Run', delegate: 'legacyDelivery',
    objectives: [], reward: 0, timeLimit: null,
  }, player, sys._ctx(player, {}), 'generated');
  const started = !!legacy.mission;
  // Walk the legacy mission to completion.
  if (legacy.mission) {
    legacy.mission.phase = 'delivery';
    legacy.mission.dropoff = { x: player.x + 10, y: player.y };
    legacy.mission.timeLeft = 60;
    legacy.mission.reward = 300;
  }
  sys.update(0.016, { x: player.x + 10, y: player.y, fuel: 50 }, { driving: true });
  check('delegate: legacy delivery runs and pays once through MissionSystem',
    started && sys.active === null && eco.cash === 300 && sys.stats.byCategory.delivery === 1,
    `started=${started} cash=${eco.cash} active=${!!sys.active}`);
}

/* ---- save round-trip ---- */
{
  storeSave({ missions: { storyChapter: 3, storyDone: false, stats: { completed: 7, byCategory: { taxi: 2 } } } });
  const loaded = loadSave();
  check('save: mission progression round-trips',
    loaded.missions && loaded.missions.storyChapter === 3 && loaded.missions.stats.completed === 7);
}

console.log(failures ? `\nPHASE 9 FAILURES: ${failures}` : '\nPHASE 9 MISSIONS TEST PASS');
process.exit(failures ? 1 : 0);
