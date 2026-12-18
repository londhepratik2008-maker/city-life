// Phase A5: voice manager with fake browser speech APIs (headless).
const base = new URL('../src/', import.meta.url).href;
const { NpcVoiceManager } = await import(base + 'ai/voice.js');
const { getMainNpcProfile } = await import(base + 'ai/npcProfiles.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

/* ---- fakes ---- */
class FakeRecognition {
  constructor() { FakeRecognition.instance = this; this.started = false; this.stopped = false; }
  start() { this.started = true; }
  stop() { this.stopped = true; this.onend?.(); }
  emit(transcript, isFinal) {
    this.onresult?.({ resultIndex: 0, results: [{ 0: { transcript }, isFinal }] });
  }
  emitError(error) { this.onerror?.({ error }); }
}
class FakeUtterance {
  constructor(text) { this.text = text; }
}
function fakeWindow() {
  const spoken = [];
  let cancels = 0;
  const win = {
    SpeechRecognition: FakeRecognition,
    SpeechSynthesisUtterance: FakeUtterance,
    speechSynthesis: {
      speak: (u) => spoken.push(u),
      cancel: () => { cancels++; },
      getVoices: () => [
        { name: 'Microsoft Zira', lang: 'en-US' },
        { name: 'Microsoft David', lang: 'en-US' },
        { name: 'Google UK English Female', lang: 'en-GB' },
      ],
      _spoken: spoken,
      _cancels: () => cancels,
    },
  };
  return win;
}
const sofia = getMainNpcProfile('sofia');
const tomas = getMainNpcProfile('tomas');

/* ---- unsupported browser ---- */
{
  let err = null;
  const vm = new NpcVoiceManager({ windowObj: {}, onError: (c) => { err = c; } });
  check('voice: unsupported browser reports no input/synthesis',
    vm.inputSupported === false && vm.synthesisSupported === false);
  check('voice: unsupported startListening fails with not-supported',
    vm.startListening() === false && err === 'not-supported', String(err));
  check('voice: unsupported speak is a silent no-op', vm.speak('hello', sofia) === false);
}

/* ---- settings gates ---- */
{
  const win = fakeWindow();
  const off = new NpcVoiceManager({ windowObj: win, settingsProvider: () => ({ tts: false, voiceInput: false, volume: 1 }) });
  check('voice: TTS toggle off -> speak no-op', off.speak('hello', sofia) === false && win.speechSynthesis._spoken.length === 0);
  check('voice: voice-input toggle off -> startListening no-op', off.startListening() === false);

  const muted = new NpcVoiceManager({ windowObj: win, settingsProvider: () => ({ muted: true }) });
  check('voice: master mute silences TTS', muted.speak('hello', sofia) === false && win.speechSynthesis._spoken.length === 0);
}

/* ---- per-NPC voices ---- */
{
  const win = fakeWindow();
  const vm = new NpcVoiceManager({ windowObj: win, settingsProvider: () => ({ volume: 0.5 }) });
  check('voice: Sofia speaks bright/fast', vm.speak('Best street ever!', sofia) === true
    && win.speechSynthesis._spoken[0].pitch === sofia.voice.pitch
    && win.speechSynthesis._spoken[0].rate === sofia.voice.rate
    && win.speechSynthesis._spoken[0].volume === 0.5
    && /zira/i.test(win.speechSynthesis._spoken[0].voice?.name || ''), JSON.stringify(win.speechSynthesis._spoken[0]));
  check('voice: Tomas speaks low/slow (distinct from Sofia)',
    vm.speak('Bring it round.', tomas) === true
    && win.speechSynthesis._spoken[1].pitch === tomas.voice.pitch
    && win.speechSynthesis._spoken[1].pitch !== win.speechSynthesis._spoken[0].pitch
    && /david/i.test(win.speechSynthesis._spoken[1].voice?.name || ''),
    JSON.stringify(win.speechSynthesis._spoken[1]));
  vm.cancel();
  check('voice: cancel() stops speech (panel close)', win.speechSynthesis._cancels() >= 1);
}

/* ---- hold-to-talk flow ---- */
{
  const win = fakeWindow();
  const interims = [];
  let finalText = null;
  const vm = new NpcVoiceManager({
    windowObj: win,
    onInterim: (t) => interims.push(t),
    onFinalTranscript: (t) => { finalText = t; },
  });
  check('voice: startListening starts recognition (interim mode)',
    vm.startListening() === true && vm.isListening === true
    && FakeRecognition.instance.interimResults === true && FakeRecognition.instance.continuous === false);
  const rec = FakeRecognition.instance;
  rec.emit('hel', false);
  rec.emit('hello there', true);
  check('voice: interim results stream to the input', interims.includes('hel'), interims.join('|'));
  vm.stopListening();
  check('voice: release delivers the final transcript and stops listening',
    rec.stopped === true && finalText === 'hello there' && vm.isListening === false, String(finalText));

  // error path
  let errCode = null;
  const vm2 = new NpcVoiceManager({ windowObj: win, onError: (c) => { errCode = c; } });
  vm2.startListening();
  FakeRecognition.instance.emitError('not-allowed');
  check('voice: recognition errors surface via onError', errCode === 'not-allowed', String(errCode));
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL AI NPC VOICE CHECKS PASSED');
process.exit(failures ? 1 : 0);
