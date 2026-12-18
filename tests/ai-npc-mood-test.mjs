// Phase A4: mood simulation (triggers, decay) + walking behaviour.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { PedestrianManager } = await import(base + 'traffic/PedestrianManager.js');
const { NpcMemoryStore } = await import(base + 'ai/npcMemory.js');
const { MoodSystem, contextMoodFor, eventMoodFor } = await import(base + 'ai/moodSystem.js');
const { getMainNpcProfile } = await import(base + 'ai/npcProfiles.js');
const { designateLocations } = await import(base + 'gameplay/locations.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

/* ---- baselines + reply folding ---- */
{
  const mem = new NpcMemoryStore();
  const mood = new MoodSystem(mem);
  check('mood: baselines from profiles (calm reads as neutral)',
    mood.getMood('maya', getMainNpcProfile('maya')) === 'neutral'
    && mood.getMood('sofia', getMainNpcProfile('sofia')) === 'excited'
    && mood.getMood('diego', getMainNpcProfile('diego')) === 'suspicious');

  const after = mood.noteReply('diego', getMainNpcProfile('diego'),
    { line: 'Watch it.', mood: 'annoyed', emote: 'annoyed', trust_delta: -2, memory_note: '', ends_conversation: false }, 100);
  check('mood: insulting Diego (trust -2) escalates to angry and syncs to memory',
    after === 'angry' && mem.get('diego').mood === 'angry' && mood.getIntensity('diego', getMainNpcProfile('diego')) === 3,
    `mood=${after} mem=${mem.get('diego').mood}`);
}

/* ---- triggers: context + discrete events ---- */
{
  check('triggers: wanted 3+ -> Diego angry, Sofia scared',
    contextMoodFor('diego', { wantedLevel: 3 })?.mood === 'angry'
    && contextMoodFor('sofia', { wantedLevel: 4 })?.mood === 'scared');
  check('triggers: wanted 1-2 -> Diego suspicious',
    contextMoodFor('diego', { wantedLevel: 1 })?.mood === 'suspicious');
  check('triggers: crash nearby -> Sofia scared, Maya annoyed',
    contextMoodFor('sofia', { recentEvents: ['crashed a car (3s ago)'] })?.mood === 'scared'
    && contextMoodFor('maya', { recentEvents: ['crashed a car (3s ago)'] })?.mood === 'annoyed');
  check('triggers: rain -> Arjun annoyed; fine paid -> Diego grateful',
    contextMoodFor('arjun', { weather: 'rain' })?.mood === 'annoyed'
    && contextMoodFor('diego', { recentEvents: ['paid a fine at the police station'] })?.mood === 'grateful');
  check('triggers: calm context gives no override',
    contextMoodFor('maya', { wantedLevel: 0, weather: 'clear', recentEvents: [] }) === null);
  check('triggers: discrete events map (insult/crash/wanted-rise/rain)',
    eventMoodFor('diego', 'insult')?.mood === 'angry'
    && eventMoodFor('sofia', 'crash')?.mood === 'scared'
    && eventMoodFor('sofia', 'wanted-rise')?.mood === 'scared'
    && eventMoodFor('arjun', 'rain-start')?.mood === 'annoyed'
    && eventMoodFor('maya', 'rain-start') === null);
}

/* ---- decay back to baseline ---- */
{
  const mem = new NpcMemoryStore();
  const mood = new MoodSystem(mem);
  const sofia = getMainNpcProfile('sofia');
  mood.noteReply('sofia', sofia, { line: '!', mood: 'scared', emote: 'scared', trust_delta: 0, memory_note: '', ends_conversation: false }, 100);
  check('decay: grace period keeps the mood (t+20)',
    mood.tick('sofia', sofia, {}, 120) === 'scared');
  check('decay: after grace+step it returns to baseline (excited)',
    mood.tick('sofia', sofia, {}, 146) === 'excited' && mem.get('sofia').mood === 'excited');

  const diego = getMainNpcProfile('diego');
  mood.noteReply('diego', diego, { line: 'Enough.', mood: 'angry', emote: 'angry', trust_delta: -2, memory_note: '', ends_conversation: false }, 0);
  const seq = [mood.tick('diego', diego, {}, 31), mood.tick('diego', diego, {}, 46), mood.tick('diego', diego, {}, 61)];
  check('decay: intensity-3 mood steps down over ~45s to baseline (suspicious)',
    seq[0] === 'angry' && seq[1] === 'angry' && seq[2] === 'suspicious', seq.join(','));

  mood.applyContext('diego', diego, { wantedLevel: 3 }, 200);
  check('decay: live context re-triggers angry while wanted stays high',
    mood.getMood('diego', diego) === 'angry');
}

/* ---- walking behaviour: scared steps away, angry stands firm ---- */
{
  const world = createWorld({});
  designateLocations(world);
  const pm = new PedestrianManager(world, { max: 48 });
  const sofia = pm.mainNpcs().find((p) => p.npcId === 'sofia');
  const diego = pm.mainNpcs().find((p) => p.npcId === 'diego');

  // Scared: player stands 40px away; Sofia should gain distance.
  sofia.aiMood = 'scared';
  const centre = { x: sofia.x + 40, y: sofia.y };
  const before = Math.hypot(sofia.x - centre.x, sofia.y - centre.y);
  for (let i = 0; i < 45; i++) pm.update(1 / 60, centre, [], { hour: 13, playerSpeed: 0 });
  const afterDist = Math.hypot(sofia.x - centre.x, sofia.y - centre.y);
  check('behaviour: scared Sofia steps away from the player',
    afterDist > before + 8, `before=${before.toFixed(0)}px after=${afterDist.toFixed(0)}px`);

  // Angry: a moving vehicle bears down; Diego stands firm (no flee state).
  diego.aiMood = 'angry';
  const threatCar = { x: diego.x + 40, y: diego.y, speed: 120 };
  const diegoCentre = { x: diego.x, y: diego.y };
  const dx0 = diego.x; const dy0 = diego.y;
  let everReacting = false;
  for (let i = 0; i < 40; i++) {
    pm.update(1 / 60, diegoCentre, [threatCar], { hour: 13, playerSpeed: 0 });
    if (diego.state === 'reacting') everReacting = true;
  }
  const drift = Math.hypot(diego.x - dx0, diego.y - dy0);
  check('behaviour: angry Diego stands firm (never REACTING, barely moves)',
    everReacting === false && drift < 24, `reacting=${everReacting} drift=${drift.toFixed(1)}px state=${diego.state}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL AI NPC MOOD CHECKS PASSED');
process.exit(failures ? 1 : 0);
