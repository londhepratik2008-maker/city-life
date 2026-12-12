// Phase 14: multi-slot versioned persistence — migration from the
// legacy v1 key, checksum validation, backup recovery, quota-safe
// writes, settings validation. Phase 15: tutorial step machine and
// radio station cycling (pure logic, no DOM/audio hardware needed).
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }), querySelectorAll: () => [] }),
  getElementById: () => null,
};
const base = new URL('../src/', import.meta.url).href;
const { SaveManager, validateSaveData, validateSettings, SAVE_SLOTS } = await import(base + 'gameplay/saveSystem.js');
const { TutorialManager, TUTORIAL_STEPS } = await import(base + 'gameplay/tutorial.js');
const { RadioManager, RADIO_STATIONS } = await import(base + 'audio/radioManager.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

function fakeStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => { m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); },
    _map: m,
  };
}

/* ---- slots: save/load round-trip + slot info ---- */
{
  const store = fakeStorage();
  const sm = new SaveManager(store);
  const res = sm.saveSlot(2, { cash: 4321, fuel: 55, storage: [{ typeId: 'sedan_silver', plate: 'ABC-123' }] });
  const loaded = sm.loadSlot(2);
  const info = sm.slotInfo(2);
  check('slots: save/load round-trip with metadata',
    res.ok && loaded.data?.cash === 4321 && loaded.data?.fuel === 55 && loaded.source === 'slot' &&
    info.exists && info.cash === 4321 && info.slot === 2,
    `cash=${loaded.data?.cash} vehicles=${info.vehicles}`);
}

/* ---- backup rotation + corruption recovery ---- */
{
  const store = fakeStorage();
  const sm = new SaveManager(store);
  sm.saveSlot(1, { cash: 111 });
  sm.saveSlot(1, { cash: 222 }); // previous (111) rotates to .bak
  // Corrupt the primary envelope.
  store.setItem('citylife-save-slot-1', '{"version":2,"checksum":"deadbeef","data":{"cash":999}}');
  const loaded = sm.loadSlot(1);
  check('recovery: checksum mismatch falls back to rotated backup',
    loaded.source === 'backup' && loaded.data?.cash === 111,
    `source=${loaded.source} cash=${loaded.data?.cash}`);
}

/* ---- legacy v1 migration ---- */
{
  const legacy = JSON.stringify({ version: 1, cash: 777, bestLapMs: 12345, storage: [{ typeId: 'van_white', plate: 'OLD-001' }, { nope: true }] });
  const store = fakeStorage({ 'citylife-save-v1': legacy });
  const sm = new SaveManager(store);
  const loaded = sm.loadSlot(1);
  const again = sm.loadSlot(1); // second read hits the migrated slot
  check('migration: legacy v1 key migrates to slot 1 (validated, persisted)',
    loaded.source === 'legacy' && loaded.data?.cash === 777 && loaded.data?.bestLapMs === 12345 &&
    loaded.data?.storage?.length === 1 && again.source === 'slot',
    `source=${loaded.source}/${again.source} stored=${loaded.data?.storage?.length}`);
}

/* ---- quota failure cannot destroy the previous save ---- */
{
  const store = fakeStorage();
  const sm = new SaveManager(store);
  sm.saveSlot(3, { cash: 500 });
  const originalSet = store.setItem;
  store.setItem = (k, v) => { if (k === 'citylife-save-slot-3') throw new Error('QuotaExceeded'); originalSet(k, v); };
  const res = sm.saveSlot(3, { cash: 999 });
  store.setItem = originalSet;
  const after = sm.loadSlot(3);
  check('safety: failed write reports error and previous save survives (via backup/slot)',
    res.ok === false && after.data?.cash === 500,
    `ok=${res.ok} cash=${after.data?.cash} source=${after.source}`);
}

/* ---- validation repairs garbage instead of throwing ---- */
{
  const { data, issues } = validateSaveData({
    cash: -50, fuel: 9999, playerPos: { x: 'a' }, storage: 'nope', bestLapMs: -3,
    missions: { storyChapter: 99 },
  });
  check('validation: garbage fields clamped/dropped with issues recorded',
    data.cash === 0 && data.fuel === 100 && data.playerPos === null && Array.isArray(data.storage) &&
    data.bestLapMs === null && data.missions.storyChapter === 6 && issues.length >= 4,
    `issues=${issues.join('|')}`);
}

/* ---- settings: defaults, clamping, slot persistence ---- */
{
  const store = fakeStorage();
  store.setItem('citylife-settings', JSON.stringify({ masterVolume: 9, shake: false, activeSlot: 3, quality: 'bogus', keys: { interact: ['KeyF'] } }));
  const sm = new SaveManager(store);
  const s = sm.settings;
  sm.saveSettings({ musicVolume: 0.25 });
  const reloaded = new SaveManager(store).settings;
  check('settings: clamped/validated on load, persisted across instances',
    s.masterVolume === 1 && s.shake === false && s.activeSlot === 3 && s.quality === 'auto' &&
    s.keys?.interact?.[0] === 'KeyF' && reloaded.musicVolume === 0.25,
    `master=${s.masterVolume} slot=${s.activeSlot} quality=${s.quality}`);
  check('slots constant: three slots', JSON.stringify(SAVE_SLOTS) === '[1,2,3]');
}

/* ---- tutorial step machine ---- */
{
  const seen = [];
  let doneCount = 0;
  const tut = new TutorialManager({ onStep: (t) => seen.push(t), onDone: () => doneCount++ });
  tut.start();
  const step = (over) => tut.update({
    speed: 0, missionActive: false, onFoot: false, onFootMoved: false, panelOpened: false, saved: false, ...over,
  });
  step({ speed: 80 }); // -> mission step
  const afterDrive = tut.current?.id;
  step({ missionActive: true }); // -> exit step
  const afterMission = tut.current?.id;
  step({ onFoot: true }); // -> walk step
  step({ onFoot: true, onFootMoved: true }); // -> interact step
  step({ onFoot: true, onFootMoved: true, panelOpened: true }); // -> save step
  step({ onFoot: true, onFootMoved: true, panelOpened: true, saved: true }); // -> done
  check('tutorial: steps advance in order and finish with onDone once',
    TUTORIAL_STEPS.length >= 5 && afterDrive === 'mission' && afterMission === 'exit' &&
    tut.done && !tut.active && doneCount === 1,
    `flow=${seen.length} hints done=${doneCount}`);
  const t2 = new TutorialManager({});
  t2.start();
  t2.skip();
  check('tutorial: skip finishes immediately', t2.done && !t2.active);
}

/* ---- radio: station cycling + off state (no audio hardware) ---- */
{
  const radio = new RadioManager();
  // Classic Expansion expanded the dial to 5 music stations + Off (last row).
  const labels = [radio.stationLabel()];
  for (let i = 0; i < RADIO_STATIONS.length; i++) labels.push(radio.nextStation());
  check('radio: cycles stations and wraps to the first',
    labels[0] === RADIO_STATIONS[0].name && labels[1] === RADIO_STATIONS[1].name &&
    labels[RADIO_STATIONS.length - 1] === 'Radio Off' && labels[RADIO_STATIONS.length] === RADIO_STATIONS[0].name && radio.isOff === false,
    labels.join(' -> '));
  radio.setStationIndex(RADIO_STATIONS.length - 1);
  check('radio: persisted index restores Off state', radio.isOff && radio.stationLabel() === 'Radio Off');
  radio.update(0.016); // must be a safe no-op without an AudioContext
  check('radio: update without init is a safe no-op', true);
}

console.log(failures ? `\nPHASE 14/15 FAILURES: ${failures}` : '\nPHASE 14/15 PERSISTENCE+POLISH TEST PASS');
process.exit(failures ? 1 : 0);
