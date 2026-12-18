// Phase A2: context builder, per-NPC memory, save v3 migration.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { NpcMemoryStore, sanitizeNpcAiData, MAX_HISTORY, MAX_NOTES, COMPACT_EVERY_TURNS } =
  await import(base + 'ai/npcMemory.js');
const { buildNpcContext, timeOfDayLabel, NpcEventLog } = await import(base + 'ai/contextBuilder.js');
const { SaveManager, SAVE_VERSION, validateSaveData } = await import(base + 'gameplay/saveSystem.js');
const { createNpcServer } = await import(new URL('../server/server.mjs', import.meta.url).href);

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

/* ---- memory: history trimming, notes cap, trust/mood ---- */
{
  const mem = new NpcMemoryStore();
  mem.recordMeeting('maya', 1000);
  mem.recordMeeting('maya', 2000);
  for (let i = 0; i < MAX_HISTORY + 4; i++) mem.pushHistory('maya', i % 2 ? 'npc' : 'player', `msg ${i}`);
  const e = mem.get('maya');
  check('memory: history capped at last 6 messages', e.history.length === MAX_HISTORY && e.history[0].text === 'msg 4' && e.timesMet === 2, e.history.map((h) => h.text).join(','));

  for (let i = 0; i < MAX_NOTES + 3; i++) mem.addNote('maya', `note ${i}`);
  mem.addNote('maya', 'note 10'); // duplicate of the newest -> deduped
  check('memory: notes capped at 8, duplicates ignored', mem.get('maya').notes.length === MAX_NOTES && mem.get('maya').notes.at(-1) === 'note 10', mem.get('maya').notes.join(','));

  mem.applyReply('maya', { line: 'Take care now.', mood: 'grateful', emote: 'grateful', trust_delta: 3, memory_note: 'Player was polite.', ends_conversation: false });
  check('memory: applyReply moves trust/mood/history/note',
    mem.get('maya').trust === 3 && mem.get('maya').mood === 'grateful'
    && mem.get('maya').history.at(-1).text === 'Take care now.'
    && mem.get('maya').notes.includes('Player was polite.'), JSON.stringify(mem.snapshotForServer('maya')));

  mem.adjustTrust('maya', 999);
  check('memory: trust clamped to 100', mem.get('maya').trust === 100);
  mem.adjustTrust('maya', -999);
  check('memory: trust clamped to 0', mem.get('maya').trust === 0);

  check('memory: unknown npc id is rejected', mem.get('nobody') === null && mem.recordMeeting('nobody') === null);
}

/* ---- memory: compaction flag + markCompacted ---- */
{
  const mem = new NpcMemoryStore();
  let shouldCompact = false;
  for (let i = 0; i < COMPACT_EVERY_TURNS; i++) {
    mem.addNote('arjun', `rumour ${i}`);
    shouldCompact = mem.applyReply('arjun', {
      line: `Line ${i}.`, mood: 'happy', emote: 'happy', trust_delta: 0, memory_note: '', ends_conversation: false,
    }).shouldCompact;
  }
  check(`memory: compaction flagged after ${COMPACT_EVERY_TURNS} turns`, shouldCompact === true);
  mem.markCompacted('arjun', 'Arjun traded many rumours with the player.');
  const e = mem.get('arjun');
  check('memory: markCompacted stores summary, clears notes, resets counter',
    e.summary === 'Arjun traded many rumours with the player.' && e.notes.length === 0 && e.turnsSinceCompact === 0);
  const snap = mem.snapshotForServer('arjun');
  check('memory: server snapshot carries summary after notes, history <= 6',
    snap.notes.includes(e.summary) && snap.history.length <= MAX_HISTORY, JSON.stringify(snap.notes));
}

/* ---- memory: serialize/load round-trip + garbage tolerance ---- */
{
  const mem = new NpcMemoryStore();
  mem.applyReply('diego', { line: 'Move along.', mood: 'suspicious', emote: 'suspicious', trust_delta: -2, memory_note: 'Player was rude.', ends_conversation: false });
  const blob = JSON.parse(JSON.stringify(mem.serialize()));
  const restored = new NpcMemoryStore(blob);
  check('memory: serialize -> load round-trip preserves state',
    restored.get('diego').trust === 0 && restored.get('diego').notes[0] === 'Player was rude.'
    && restored.get('diego').history.at(-1).text === 'Move along.');

  const dirty = sanitizeNpcAiData({
    entries: {
      maya: { trust: 9999, mood: 'bogus', history: Array.from({ length: 20 }, () => ({ role: 'x', text: 'hi' })), notes: 'nope' },
      nobody: { trust: 50 },
    },
  });
  check('memory: sanitize clamps trust, normalizes mood, trims history, drops unknown NPCs',
    dirty.entries.maya.trust === 100 && dirty.entries.maya.mood === 'neutral'
    && dirty.entries.maya.history.length === MAX_HISTORY && dirty.entries.nobody === undefined,
    JSON.stringify(dirty.entries.maya));
  check('memory: sanitize(null) is an empty v1 blob', sanitizeNpcAiData(null).entries.maya === undefined && sanitizeNpcAiData(null).version === 1);
}

/* ---- context builder + event log ---- */
{
  check('context: timeOfDayLabel follows the clock',
    timeOfDayLabel(3) === 'night' && timeOfDayLabel(8) === 'morning'
    && timeOfDayLabel(13) === 'afternoon' && timeOfDayLabel(19) === 'evening' && timeOfDayLabel(23) === 'night');

  const log = new NpcEventLog();
  log.log('crashed a car', 100);
  log.log('crashed a car', 103); // deduped within window
  log.log('paid a fine', 120);
  check('events: identical text deduped within the window', log.events.length === 2, log.events.map((e) => e.text).join(','));

  const ctx = buildNpcContext({
    hour: 15, weatherKind: 'rain', districtName: 'Downtown', wantedLevel: 2, cash: 340,
    onFoot: false, vehicleName: 'Grandon Sedan', vehicleDamage: 72,
    events: log.recent(), nowSec: 140,
  });
  check('context: builder shapes the server contract (incl. event ages)',
    ctx.timeOfDay === 'afternoon' && ctx.hour === 15 && ctx.weather === 'rain' && ctx.district === 'Downtown'
    && ctx.wantedLevel === 2 && ctx.cash === 340 && ctx.playerMode === 'driving'
    && ctx.vehicleDamage === 72 && ctx.recentEvents[0] === 'crashed a car (40s ago)',
    JSON.stringify(ctx));

  const foot = buildNpcContext({ hour: 2, onFoot: true, vehicleName: 'Grandon Sedan', vehicleDamage: 90 });
  check('context: on foot omits vehicle fields', foot.playerMode === 'on foot' && foot.vehicleName === undefined && foot.vehicleDamage === undefined);
}

/* ---- save v3: old saves still load, npcAi round-trips ---- */
{
  check('save: SAVE_VERSION is 3', SAVE_VERSION === 3, `v${SAVE_VERSION}`);

  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  // A v2 slot envelope (no checksum field = accepted) must migrate in memory.
  store.set('citylife-save-slot-2', JSON.stringify({ version: 2, savedAt: 1, data: { cash: 500, storage: [] } }));
  const sm = new SaveManager(storage);
  const loadedV2 = sm.loadSlot(2);
  check('save: v2 slot loads and gains an empty npcAi blob',
    loadedV2.data?.cash === 500 && loadedV2.data.npcAi?.version === 1 && Object.keys(loadedV2.data.npcAi.entries).length === 0,
    JSON.stringify(loadedV2.data?.npcAi));

  // Legacy v1 flat save still migrates.
  const store2 = new Map([['citylife-save-v1', JSON.stringify({ version: 1, cash: 777, bestLapMs: 12345 })]]);
  const storage2 = { getItem: (k) => (store2.has(k) ? store2.get(k) : null), setItem: (k, v) => store2.set(k, String(v)), removeItem: (k) => store2.delete(k) };
  const sm2 = new SaveManager(storage2);
  const legacy = sm2.loadSlot(1);
  check('save: legacy v1 save loads with npcAi default',
    legacy.source === 'legacy' && legacy.data.cash === 777 && legacy.data.npcAi?.version === 1, legacy.source);

  // Round-trip: npcAi survives save -> reload; unknown NPCs dropped.
  const mem = new NpcMemoryStore();
  mem.applyReply('sofia', { line: 'Best street ever!', mood: 'excited', emote: 'excited', trust_delta: 2, memory_note: 'Player helped Sofia.', ends_conversation: false });
  const blob = mem.serialize();
  blob.entries.nobody = { trust: 99 };
  const res = sm.saveSlot(3, { cash: 42, storage: [], npcAi: blob });
  const reloaded = sm.loadSlot(3);
  check('save: npcAi round-trips through a v3 envelope',
    res.ok === true && reloaded.data.npcAi.entries.sofia?.trust === 2
    && reloaded.data.npcAi.entries.nobody === undefined
    && JSON.parse(store.get('citylife-save-slot-3')).version === 3,
    JSON.stringify(reloaded.data?.npcAi?.entries?.sofia));

  const { data } = validateSaveData({ cash: 1 });
  check('save: validateSaveData always emits npcAi', data.npcAi?.version === 1);
}

/* ---- server compact mode (mock) ---- */
{
  const server = createNpcServer({ mode: 'mock', maxPerMinute: 100, maxPerDay: 1000 });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const res = await fetch(`${base}/api/npc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ npcId: 'arjun', mode: 'compact', memory: { notes: ['Player likes rumours.', 'Player paid a fine.'] } }),
    });
    const json = await res.json();
    check('server compact (mock): notes become a summary line',
      res.status === 200 && json.reply.line.includes('Player likes rumours') && json.reply.trust_delta === 0,
      JSON.stringify(json?.reply));
    const empty = await fetch(`${base}/api/npc`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Connection: 'close' },
      body: JSON.stringify({ npcId: 'arjun', mode: 'compact', memory: { notes: [] } }),
    });
    check('server compact (mock): no notes -> 400', empty.status === 400);
    await empty.text();
  } finally {
    await new Promise((r) => server.close(r));
  }
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL AI NPC MEMORY CHECKS PASSED');
// No process.exit(): on Windows, exiting right after server.close() can
// trip a libuv handle assertion. Let the loop drain naturally instead.
process.exitCode = failures ? 1 : 0;
