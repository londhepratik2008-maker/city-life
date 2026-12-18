// Phase A3: reaction-first interaction flow, glass panel, input capture.
// Headless: fake DOM for the panel, stubbed fetch for the AI service
// (never the network, never the real Gemini API).
class FakeEl {
  constructor(id = '') {
    this.id = id;
    this.children = [];
    this.style = {};
    this.dataset = {};
    this.hidden = false;
    this.textContent = '';
    this.value = '';
    this.className = '';
    this._listeners = {};
    this.focused = false;
    const classes = new Set();
    this.classList = {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      contains: (c) => classes.has(c),
    };
  }
  addEventListener(type, fn) { (this._listeners[type] ||= []).push(fn); }
  dispatch(type, event = {}) {
    for (const fn of this._listeners[type] || []) fn({ preventDefault() {}, stopPropagation() {}, ...event });
  }
  appendChild(child) { this.children.push(child); return child; }
  focus() { this.focused = true; }
}
const registry = new Map();
function fakeEl(id, hidden = false) { const e = new FakeEl(id); e.hidden = hidden; registry.set(id, e); return e; }
for (const id of ['npc-panel-name', 'npc-panel-role', 'npc-panel-avatar', 'npc-panel-mood',
  'npc-panel-status', 'npc-panel-line', 'npc-panel-hint', 'npc-panel-key', 'npc-panel-input',
  'npc-panel-mic', 'npc-panel-thinking']) fakeEl(id, id === 'npc-panel-thinking');
fakeEl('npc-panel', true);
fakeEl('npc-panel-input-row', true);
globalThis.document = {
  getElementById: (id) => registry.get(id) || null,
  createElement: () => new FakeEl(),
  createTextNode: (t) => ({ textContent: t }),
};

const base = new URL('../src/', import.meta.url).href;
const { NpcPanel } = await import(base + 'ui/npcPanel.js');
const { InputManager } = await import(base + 'input/inputManager.js');
const { NpcAiService } = await import(base + 'ai/npcAiService.js');
const { NpcInteractionController, NpcInteractionState } = await import(base + 'ai/npcInteraction.js');
const { NpcMemoryStore } = await import(base + 'ai/npcMemory.js');
const { getMainNpcProfile } = await import(base + 'ai/npcProfiles.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };
const flush = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)); };

let fakeNow = 1000000;
const fetchStub = async (url) => {
  if (String(url).includes('/api/health')) {
    return { ok: true, status: 200, json: async () => ({ ok: true, mode: 'mock', model: 'mock', limits: { maxPerDay: 200, maxPerMinute: 10 } }) };
  }
  return {
    ok: true, status: 200,
    json: async () => ({
      ok: true, source: 'mock',
      reply: { line: 'Stubbed NPC line.', mood: 'happy', emote: 'happy', trust_delta: 1, memory_note: 'stub note', ends_conversation: false },
    }),
  };
};

const memory = new NpcMemoryStore();
const service = new NpcAiService({ memory, fetchFn: fetchStub, now: () => fakeNow });
const input = new InputManager();
const timers = [];
const events = [];
const profile = getMainNpcProfile('maya');
const ped = { isMainNpc: true, npcId: 'maya', mainProfile: profile, x: 100, y: 100, state: 'walking', aiEmote: null, aiMood: null };

const panel = new NpcPanel({
  setTimeoutFn: (fn, ms) => { timers.push({ fn, ms }); return timers.length; },
  clearTimeoutFn: (id) => { timers[id - 1] = null; },
  onSubmit: (text) => { events.push(`submit:${text}`); panel.closeInput(); void interaction.respond(text); },
  onCancel: () => { events.push('cancel'); interaction.cancelInput(); },
  onFadeTimeout: () => { events.push('fade'); interaction.close('fade'); },
  onInputCaptureChange: (on) => input.setInputCapture(on),
  reduceMotion: () => false,
});
panel.setKeyHint('G');

const interaction = new NpcInteractionController({
  service, memory, tileSize: 32,
  hooks: {
    onInstantEmote: (p) => { events.push('instant-emote'); p.aiEmote = 'speech'; },
    onShow: ({ reply, phase }) => { events.push(`show:${phase}`); panel.show({ profile, reply, statusText: service.statusLabel() }); },
    onThinking: () => { events.push('thinking'); panel.showThinking(); },
    onInputOpen: () => { events.push('input-open'); panel.openInput(); },
    onGoodbye: ({ line }) => { events.push(`goodbye:${line}`); panel.showGoodbye(line); },
    onClose: (reason) => { events.push(`close:${reason}`); panel.close(); },
    getContext: () => ({ district: 'Downtown', wantedLevel: 0 }),
  },
});

const snapNear = () => ({
  playerX: ped.x + 40, playerY: ped.y, onFoot: true, speed: 0,
  peds: [ped], context: { district: 'Downtown', wantedLevel: 0 },
});

/* ---- trigger: instant emote first, then the AI line in the panel ---- */
interaction.update(snapNear());
await flush();
check('flow: instant emote fires before the panel line',
  events[0] === 'instant-emote' && events[1] === 'show:reaction', events.join(' > '));
check('flow: panel open with the NPC line, name and [G] hint',
  interaction.state === NpcInteractionState.OPEN && panel.isOpen
  && registry.get('npc-panel-line').textContent === 'Stubbed NPC line.'
  && registry.get('npc-panel-name').textContent === 'Maya'
  && registry.get('npc-panel-hint').hidden === false
  && registry.get('npc-panel-key').textContent === 'G',
  `state=${interaction.state}`);
check('flow: reaction recorded in memory (meeting + npc history)',
  memory.get('maya').timesMet === 1 && memory.get('maya').history.at(-1).text === 'Stubbed NPC line.');

/* ---- [G] respond -> input capture -> movement keys must not leak ---- */
check('flow: requestRespond opens the input', interaction.requestRespond() === true && interaction.isInputOpen && panel.isInputOpen);
check('capture: InputManager is in capture mode', input.inputCapture === true);
input._onKeyDown({ code: 'KeyW', key: 'w', repeat: false, preventDefault() {} });
check('capture: typing W while answering does not accelerate', input.isDown('accelerate') === false);
input.setInputCapture(false);
input._onKeyDown({ code: 'KeyW', key: 'w', repeat: false, preventDefault() {} });
check('capture: keys work again after capture ends', input.isDown('accelerate') === true);
input._onKeyUp({ code: 'KeyW', preventDefault() {} });
input.setInputCapture(true); // restore for the submit flow below

/* ---- submit one line (Enter in the input) -> thinking -> reply ---- */
const inputEl = registry.get('npc-panel-input');
inputEl.value = 'thanks for checking on me';
inputEl.dispatch('keydown', { key: 'Enter' });
await flush();
check('flow: Enter submits, thinking shows, NPC reply lands in the panel',
  events.includes('submit:thanks for checking on me') && events.includes('thinking')
  && interaction.state === NpcInteractionState.OPEN
  && registry.get('npc-panel-line').textContent === 'Stubbed NPC line.'
  && input.inputCapture === false, events.join(' > '));
check('flow: exchange appended to memory history (player then npc)',
  memory.get('maya').history.at(-2).text === 'thanks for checking on me'
  && memory.get('maya').history.at(-1).text === 'Stubbed NPC line.');

/* ---- Esc cancels input back to the hint; fade closes the panel ---- */
interaction.requestRespond();
inputEl.value = 'never mind';
inputEl.dispatch('keydown', { key: 'Escape' });
check('flow: Esc cancels input, back to [G] hint, capture released',
  interaction.state === NpcInteractionState.OPEN && !panel.isInputOpen && input.inputCapture === false);
const fadeTimer = timers.filter(Boolean).at(-1);
check('panel: an 8s fade timer is armed', !!fadeTimer && fadeTimer.ms === 8000, fadeTimer ? `ms=${fadeTimer.ms}` : 'none');
fadeTimer.fn();
check('flow: fade timeout closes the panel', interaction.state === NpcInteractionState.IDLE && !panel.isOpen && events.includes('close:fade'));

/* ---- cooldown: no instant re-trigger; walk-away goodbye later ---- */
const emoteCount = events.filter((e) => e === 'instant-emote').length;
interaction.update(snapNear());
await flush();
check('cooldown: re-approach within 30s does not re-trigger',
  events.filter((e) => e === 'instant-emote').length === emoteCount && interaction.state === NpcInteractionState.IDLE);

fakeNow += 31000; // cooldown expired
interaction.update(snapNear());
await flush();
check('flow: after cooldown the NPC reacts again', events.filter((e) => e === 'instant-emote').length === emoteCount + 1);
interaction.update({ playerX: ped.x + 5000, playerY: ped.y, onFoot: true, speed: 0, peds: [ped], context: {} });
check('flow: walking away says goodbye (local line) and closes',
  events.some((e) => e.startsWith('goodbye:')) && interaction.state === NpcInteractionState.IDLE, events.join(' > '));

/* ---- fallback: no server (standalone) still yields a usable line ---- */
{
  const deadService = new NpcAiService({ memory: new NpcMemoryStore(), fetchFn: async () => { throw new Error('no server'); }, now: () => fakeNow });
  const reply = await deadService.reaction('maya', profile, { wantedLevel: 0 });
  check('fallback: unreachable server -> local line, status fallback',
    reply.source === 'fallback' && reply.line.length > 0 && deadService.status === 'fallback' && /FALLBACK/.test(deadService.statusLabel()),
    `${reply.source} "${reply.line}" ${deadService.statusLabel()}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL AI NPC INTERACTION CHECKS PASSED');
process.exit(failures ? 1 : 0);
