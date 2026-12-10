// Cheat test: typed OHHELLNO detection + wanted decreaseLevel.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { InputManager } = await import(base + 'input/inputManager.js');
const { WantedSystem } = await import(base + 'gameplay/wantedSystem.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const type = (im, text) => {
  for (const ch of text) {
    im._onKeyDown({ code: 'Key' + ch.toUpperCase(), key: ch, repeat: false, preventDefault() {} });
    im._onKeyUp({ code: 'Key' + ch.toUpperCase(), key: ch, preventDefault() {} });
  }
};

// Input buffer: noise letters before the code still match (suffix match).
const im = new InputManager();
type(im, 'wasd');
check('no match on random letters', im.matchCheat('ohhellno') === false);
type(im, 'ohhellno');
check('OHHELLNO detected', im.matchCheat('ohhellno') === true);
check('match consumed (fires once)', im.matchCheat('ohhellno') === false);
// Case-insensitive + repeat presses ignored.
const im2 = new InputManager();
type(im2, 'OhHeLlNo');
check('mixed case detected', im2.matchCheat('OHHELLNO') === true);

// LEAVEMEALONE (full clear) + typingCheat prefix detection for mute suppression.
const im3 = new InputManager();
type(im3, 'leaveme');
check('typingCheat detects mid-word prefix', im3.typingCheat(['leavemealone', 'ohhellno']) === true);
type(im3, 'alone');
check('LEAVEMEALONE detected', im3.matchCheat('leavemealone') === true);
check('buffer consumed after LEAVEMEALONE', im3.matchCheat('leavemealone') === false);
const im4 = new InputManager();
type(im4, 'downtown');
check('typingCheat false on ordinary words', im4.typingCheat(['leavemealone', 'ohhellno']) === false);

// Wanted decrease.
const w = new WantedSystem();
w.reportEvent('collideTraffic', { intensity: 2.5 });
for (let i = 0; i < 20; i++) w.update(0.1, { detected: false });
w.reportEvent('collideTraffic', { intensity: 2.5 });
for (let i = 0; i < 20; i++) w.update(0.1, { detected: false });
w.reportEvent('collideTraffic', { intensity: 2.5 });
const lv = w.level;
check('setup level >=2', lv >= 2, `level=${lv} heat=${w.heat.toFixed(1)}`);
const d1 = w.decreaseLevel(1);
check('decreaseLevel drops one star', d1 === true && w.level === lv - 1, `level=${w.level} heat=${w.heat}`);
let guard = 0;
while (w.level > 0 && guard++ < 10) w.decreaseLevel(1);
check('repeated cheat clears to zero', w.level === 0 && w.heat === 0);
check('decrease at zero returns false', w.decreaseLevel(1) === false);

console.log(failures === 0 ? '\nCHEAT TEST PASS' : `\nCHEAT TEST FAILURES: ${failures}`);
process.exit(failures === 0 ? 0 : 1);
