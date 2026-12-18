# CITY LIFE — 2-Minute Hackathon Demo Script

The story to tell: **the city notices you.** Five named NPCs watch what
you do — your driving, your wanted level, the weather — react first,
remember you, change mood, and talk back typed or by voice. The AI is
Gemini behind a small Node proxy; if anything fails live on stage, the
game falls back to local lines and the show goes on.

## Before you present (checklist)

- [ ] **Record a backup demo video first** (this script, end to end) in
      case the live API or venue network fails on stage. Seriously — do
      this the day before.
- [ ] Start the server: `npm start` → game at <http://localhost:5173>.
      Default with no `.env` is **mock mode** (fully offline, scripted
      personality lines) — perfect for rehearsal and as the no-network
      fallback. For the live show, copy `.env.example` to `.env`, add
      `GEMINI_API_KEY`, set `NPC_AI_MODE=live`, restart.
- [ ] Open the game in **Chrome or Edge** (voice input needs their
      SpeechRecognition; Firefox has synthesis only).
- [ ] Use a fresh save slot (or Continue) so trust starts near zero.
- [ ] Know the five spots: gold markers on the minimap; a pulsing `!`
      head icon appears within ~6 tiles. Maya = hospital, Arjun = food
      market, Sofia = beach boardwalk, Tomas = garage, Diego = police
      station.
- [ ] Panel status (bottom-right glass panel) reads `AI LIVE`, `AI MOCK`
      or `AI FALLBACK` — glance at it before the demo; never apologise
      for fallback, just narrate it as resilience if it happens.

## The 2 minutes

### 0:00–0:25 · (1) Maya reacts to your damaged car

Ram a wall / traffic a few times until the car smokes (damage ≥ 35),
then drive slowly up to **Maya** at the hospital (gold marker) and stop
next to her. Instant emote bubble first, then her line — in mock mode:
*"That car looks worse than some of my patients. Let me patch you up
before it gets worse."* (Live mode will improvise its own version.)
Press **[G]**, type one line — e.g. *"Sorry, rough day."* — Enter.

> Say: *"She noticed the damage before I said a word — the context
> includes vehicle damage, weather, district, wanted level."*

### 0:25–0:50 · (2) Diego reacts to your wanted level

Earn 1–2 stars (clip traffic fast / hit a police car), then roll up
slowly to **Diego** by the police station. At 1–2★ he warns you; live
Gemini will be clipped and suspicious. At 3★+ he turns openly hostile.
Then pay your fine at the station panel — come back and his tone softens
(the fine is in his context and memory).

> Say: *"Same NPC, different situation, different person."*

### 0:50–1:15 · (3) Arjun remembers you

Walk away, do anything for 30+ seconds, come back to **Arjun** at the
market. He greets you as a returning customer. Mention something earlier
in the chat (or just be returning) — his memory notes and trust carried
it. (Bonus: save at a safehouse, reload, return — memory persists per
save slot.)

> Say: *"Trust, last 6 messages, and long-term notes — saved with your
> game, per NPC."*

### 1:15–1:40 · (4) A mood change

Type something rude to **Diego** (*"You're useless, shut up"*). Watch
the emote bubble flip to angry, the panel border tint red, and Diego
*stand firm* in traffic instead of fleeing. Now crash theatrically near
**Sofia** on the beach: she gets scared (scared emote) and literally
steps away from you. Wait ~45 s of calm and moods drift back to baseline.

> Say: *"Mood is simulated — trust deltas, events, weather, wanted —
> with decay. It changes bubbles, tone, and legs."*

### 1:40–2:00 · (5) Talk to them — voice both ways

Stand next to anyone, press **[G]**, then **hold [V]** (or hold the MIC
button) and say: *"Hey, what's the story around here?"* Release —
auto-send fires, they reply typed **and spoken** in their own voice
(Tomas low and slow, Sofia bright and fast).

> Say: *"One line in, one or two lines back. No chat window, no log —
> the city stays alive behind frosted glass."*

Close: *"Gemini behind a tiny Node proxy — key never touches the
browser. Mock mode runs the whole demo offline, and if the API dies the
game falls back to local lines without freezing. Questions?"*

## If something goes wrong live

| Situation | On-stage move |
|---|---|
| Panel says `AI FALLBACK` | Keep going — say *"and here's graceful degradation"*; lines still react (mock personas/fallback lines) |
| Gemini slow/quota (`429`) | Server returns a coded error; client falls back instantly (6 s timeout max) |
| Mic permission denied | Type the line instead — same result, one keystroke slower |
| No network at venue | Restart with `NPC_AI_MODE=mock` (the default) — the full script above works unchanged |
| Standalone HTML only | Same fallback behaviour; panel status shows `AI FALLBACK · no server` |

## Where everything lives

`server/server.mjs` (Gemini proxy) · `src/ai/` (profiles, memory,
context, service, mood, voice, sounds) · `src/ui/npcPanel.js` (glass
panel) · `docs/AI-NPC-SYSTEM.md` (contract + verified API notes).
