// Phase 5 headless verification: race mode, best-lap persistence, audio logic.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
// localStorage stub (persistent across manager instances in this process).
const storeMap = new Map();
globalThis.localStorage = {
  getItem: (k) => (storeMap.has(k) ? storeMap.get(k) : null),
  setItem: (k, v) => storeMap.set(k, String(v)),
  removeItem: (k) => storeMap.delete(k),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { RoadGraph } = await import(base + 'gameplay/roadGraph.js');
const { RaceManager, formatLapTime } = await import(base + 'gameplay/raceManager.js');
const { EngineAudio } = await import(base + 'audio/engineAudio.js');
const { loadSave, storeSave } = await import(base + 'gameplay/saveData.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({ width: 208, height: 148 });
const ts = world.tileSize;
const graph = new RoadGraph(world);
const player = { x: (103 + 0.5) * ts, y: (50 + 0.5) * ts };

/* ---- Race lifecycle ---- */
const race = new RaceManager(world, { roadGraph: graph, onNotify: () => {} });
check('best lap starts empty', race.bestLapMs === null);
check('race starts', race.start(player) === true, `checkpoints=${race.checkpoints.length}`);
check('phase countdown', race.phase === 'countdown');
check('marker is first checkpoint', !!race.getMarker());
for (let i = 0; i < 10 && race.phase === 'countdown'; i++) race.update(0.5, player);
check('countdown ends -> racing', race.phase === 'racing');
// Out-of-order teleport must NOT advance.
const lastCp = race.checkpoints[race.checkpoints.length - 1];
player.x = lastCp.x; player.y = lastCp.y;
race.update(0.05, player);
check('out-of-order checkpoint ignored', race.index === 0, `index=${race.index}`);
// Now drive the sequence in order.
let guard = 0;
while (race.phase === 'racing' && guard++ < 40) {
  const m = race.getMarker();
  player.x = m.x; player.y = m.y;
  race.update(0.05, player);
}
check('race finishes at final checkpoint', race.phase === 'finished', `final=${race.finalTimeMs}ms checkpoints=${race.checkpoints.length}`);
check('best lap recorded', race.bestLapMs === race.finalTimeMs && race.bestLapMs > 0, `best=${formatLapTime(race.bestLapMs)}`);
check('formatLapTime', formatLapTime(83456) === '1:23.456' && formatLapTime(null) === '--:--.-');

// Persistence: fresh manager (new "session") loads the same best lap.
const race2 = new RaceManager(world, { roadGraph: graph, onNotify: () => {} });
check('best lap persists across sessions', race2.bestLapMs === race.bestLapMs, `loaded=${race2.bestLapMs}`);

// Abort path.
race2.start(player);
race2.abort();
check('abort returns to idle', race2.phase === 'idle');

/* ---- Save merge ---- */
storeSave({ muted: true });
const merged = loadSave();
check('save merge keeps best lap + mute', merged.bestLapMs === race.bestLapMs && merged.muted === true && merged.version === 1,
  JSON.stringify(merged));

/* ---- Audio logic (no Web Audio in Node: must no-op safely) ---- */
const p0 = EngineAudio.pitchForSpeed(0, false);
const p1 = EngineAudio.pitchForSpeed(300, false);
const p2 = EngineAudio.pitchForSpeed(600, false);
const pN = EngineAudio.pitchForSpeed(600, true);
check('pitch rises with speed', p0 < p1 && p1 < p2, `${p0.toFixed(0)} < ${p1.toFixed(0)} < ${p2.toFixed(0)}`);
check('nitro lifts pitch', pN > p2, `${pN.toFixed(0)} > ${p2.toFixed(0)}`);
const audio = new EngineAudio();
let audioThrew = false;
try {
  audio.update({ speed: 200, throttle: true, drifting: true, driftIntensity: 0.5, nitroActive: true, collided: true });
  audio.setMuted(true);
  audio.setSuspended(true);
} catch { audioThrew = true; }
check('audio no-ops safely without Web Audio', !audioThrew && audio.muted === true);

console.log(failures === 0 ? '\nPHASE 5 TEST PASS' : `\nPHASE 5 TEST FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
