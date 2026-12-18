# CITY LIFE — AI NPC Interaction System

A Gemini-powered conversation system for the five named main NPCs (Maya,
Arjun, Sofia, Tomas, Diego). The NPC notices the player first, reacts in
1–2 lines, the player answers with one line, and the NPC replies in
character with a mood and emotion. No chat log — only the current exchange
in a frosted-glass panel (Phases A3+).

**Status: Phases A0–A6 are implemented, tested and committed
(one commit per phase).** The only remaining step is a live-mode check
with a real `GEMINI_API_KEY` in `.env` (all live-Gemini code paths are
tested against mocked fetch; mock mode needs no key at all).

| Phase | What | State |
|---|---|---|
| A0 | Backend + Gemini proxy (`server/`), `.env.example`, mock mode | ✅ done |
| A1 | NPC profiles + placement (`src/ai/npcProfiles.js`, fixed homes, proximity) | ✅ done |
| A2 | Context, memory, persistence (save version bump + migration) | ✅ done |
| A3 | Reaction-first flow + glass panel (`src/ui/npcPanel.js`, `[G]` key) | ✅ done |
| A4 | Mood/emotion simulation (`src/ai/moodSystem.js`) | ✅ done |
| A5 | Voice input/output (`src/ai/voice.js`) | ✅ done |
| A6 | Reliability, demo mode, README hackathon section, `docs/DEMO-SCRIPT.md` | ✅ done |

## Architecture

```
Browser game (src/)                Node server (server/server.mjs)
─────────────────                  ──────────────────────────────
POST /api/npc  ──────────────────►  validate + rate-limit
{ npcId, mode,                      prompt built server-side from
  playerText, context, memory }     the NPC persona (never the client)
         ▲                                   │
         │  { reply: { line, mood,           ▼  x-goog-api-key header
         │    emote, trust_delta,     Gemini generateContent REST API
         │    memory_note,                    (or scripted mock replies)
         │    ends_conversation } }
         │
GET /api/health ─────────────────►  { ok, mode, model, limits, ... }
GET /            ─────────────────►  serves the game files (same origin)
```

- The Gemini API key exists **only** on the server (`.env`, git-ignored).
  It is never sent to the browser and never appears in the standalone HTML.
- `CITY-LIFE-standalone.html` has no server: from Phase A3 the client
  detects the missing `/api/health` and runs in fallback mode (local
  lines) with a small note in the panel. The game code was unchanged in A0,
  so the standalone build (a snapshot from the baseline) is untouched
  until it is rebuilt in A6 — rebuild with `tools/build-single-html.mjs`.
- **Phase A1 placement:** the five mains spawn at boot at resolved home
  spots (Maya at a hospital entrance, Tomas at a garage, Arjun at a food
  market, Sofia on the beach boardwalk, Diego at a police station),
  keep local home/work anchors for the existing `activityFor()` routine,
  are never recycled off-screen, get a pulsing head icon within ~6 tiles
  (`renderer.js`) and steady gold minimap markers (`hud.js`), and are
  found by `src/ai/npcProximity.js` (≤3 tiles on foot, or ≤3 tiles at
  ≤160 px/s in a vehicle).
- **Phase A2 memory/context/save:** `src/ai/npcMemory.js` holds per-NPC
  trust (0–100), mood, times met, last-seen, last 6 messages, ≤8 notes
  and a compacted summary; `src/ai/contextBuilder.js` shapes the small
  request context and logs notable events (crash, fine paid, wanted
  rise, rain start — wired in `game.js`). Slot saves are now **v3**
  (`data.npcAi`); v2 slot envelopes and legacy v1 saves migrate to an
  empty memory blob and still load (tested). Every 12 turns the service
  may spend one extra `mode:"compact"` call (server-side, mock or live)
  to fold notes into the summary.
- **Phase A3 interaction:** `src/ai/npcAiService.js` (health probe →
  live/mock/fallback source, serialized queue, client-side budget caps,
  per-NPC 30 s reaction cooldown, compaction calls), `src/ai/npcInteraction.js`
  (instant local emote first, then the AI line; walk-away goodbye),
  `src/ui/npcPanel.js` + glass CSS in `styles/main.css` (bottom-right
  above the speedometer, 8 s fade, thinking indicator, `[G]` hint from
  the remappable `npcRespond` binding), and an input-capture mode in
  `InputManager` so typed replies never steer the car. Non-main
  pedestrians keep using the existing `setConversationProvider` seam
  untouched. With no server (standalone build) the service probes once,
  switches to local fallback lines, and the panel status reads
  `AI FALLBACK · no server`.
- **Phase A4 mood:** `src/ai/moodSystem.js` — replies (trust_delta ≤ −2
  lands at intensity 3; insulting Diego escalates to angry), live
  context (wanted/weather/recent events) and discrete events move the
  mood; it decays to the profile baseline after a 30 s grace + 15 s
  steps. Visible effects: canvas emote bubbles (`renderer.js`), panel
  mood dot + border tint (`data-mood`), scared mains step away from a
  close player and angry mains stand firm instead of fleeing
  (`PedestrianManager`). Mood also feeds the server prompt via memory,
  so reactions change tone with mood.
- **Phase A5 voice:** `src/ai/voice.js` — hold `[V]`/MIC speech
  recognition (interim text fills the input live; release sends it when
  auto-send is on, otherwise leaves it editable) and per-NPC TTS
  (profile pitch/rate/voice-hint; Sofia bright/fast vs Tomas low/slow).
  Settings: voice input, TTS, voice volume, auto-send (persisted in
  settings; master mute silences TTS; speech cancels on panel close).
  Unsupported browsers: MIC button disabled with a `NO MIC` note and
  typed input is completely unaffected. Note: hold-[V] is consumed
  while the response box is open (by design — it is the talk key, per
  spec), but only when recognition is actually supported.
- **Phase A6 reliability/demo:** serialized request queue + 20 s reply
  cache + health-seeded daily budget in the client service; failure
  tests for slow responses (client timeout → fallback), invalid server
  replies, quota and missing key (server suite), and prompt injection
  (server prompt capture + end-to-end mock); tiny demo status line in
  the panel (`AI LIVE · model` / `AI MOCK · offline demo` /
  `AI FALLBACK · no server`); procedural panel blips
  (`src/ai/npcSounds.js`, registered in `docs/ASSET-REGISTRY.md`);
  README hackathon section and `docs/DEMO-SCRIPT.md` (incl. the
  record-a-backup-video reminder). Standalone rebuilt with
  `tools/build-single-html.mjs` — it contains no API key and runs the
  NPCs on fallback lines.

## Known limits (by design / current phase state)

- Live Gemini is exercised only against mocked fetch in tests; a real
  key + `NPC_AI_MODE=live` is the one untested-in-CI path (mock mode is
  the default and covers the full demo offline).
- Voice input needs Chrome/Edge (`SpeechRecognition`); elsewhere the
  MIC button shows `NO MIC` and typing is unaffected.
- Compaction summary is one line-field from the `compact` call; notes
  newer than the last compaction are sent again until the next fold.
- The panel sits above the speedometer (bottom-right stacking) so the
  minimap/wanted/speedo never overlap it.
- Every AI failure returns a clear error code (below) so the client can
  fall back to the existing local lines (`getAmbientLine` / `AMBIENT_LINES`
  in `src/npcs/NpcCatalog.js`). The game must never freeze on the AI:
  requests time out after ~6 s (`NPC_AI_TIMEOUT_MS`).

## Verified Gemini findings (checked 2026-12-18)

From the official docs at <https://ai.google.dev>:

- **Endpoint (as specified for this project):**
  `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`
  with the key in the `x-goog-api-key` header. The same schema/JSON
  behaviour is now also documented for the newer Interactions API
  (`/v1beta/interactions`); this project implements `generateContent`
  per the Phase A0 contract, and the model string is configurable if we
  ever migrate.
- **Structured JSON output** is supported via `generationConfig`:
  `responseMimeType: "application/json"` plus a `responseSchema`
  (OpenAPI subset, uppercase types `OBJECT`/`STRING`/`INTEGER`/`BOOLEAN`,
  `enum` for string fields). The server validates the parsed reply again
  (length, enums, ranges) before returning it.
- **Default model: `gemini-3.5-flash-lite`** (stable). The docs describe
  it as the fastest/most cost-effective 3.5 model; `gemini-2.5-flash`
  is deprecated and API requests to it automatically route to
  `gemini-3.5-flash-lite`, and new projects are steered away from the
  2.5 family. It supports structured outputs, 1,048,576 input tokens and
  65,536 output tokens.
- **Free tier:** the model page lists free-tier input/output as free of
  charge. Rate limits are **per project** (RPM / TPM / RPD), RPD resets at
  midnight Pacific, and the rate-limits page directs you to the AI Studio
  dashboard for your project's *active* limits rather than publishing one
  fixed number for interactive Flash models — so this server uses its own
  conservative, configurable caps (below) instead of assuming a quota.
  **Check your project's limits in AI Studio before the demo.**
- Newer models deprecate `temperature`/`top_p`/`top_k` (silently ignored
  or rejected), so the server does not send them.
- A `429 RESOURCE_EXHAUSTED` from Gemini is surfaced to the client as
  `quota_exceeded` (no retry), so the game falls back to local lines.

### Local budget defaults (configurable in `.env`)

| Variable | Default | Meaning |
|---|---|---|
| `GEMINI_API_KEY` | — | Server-only key from Google AI Studio |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Fast free-tier model (above) |
| `NPC_AI_MODE` | `mock` if unset without a key | `live` or `mock` (offline scripted) |
| `NPC_AI_MAX_PER_MINUTE` | `10` | Per-IP **and** global requests/minute |
| `NPC_AI_MAX_PER_DAY` | `200` | Global requests/day (server UTC day bucket) |
| `NPC_AI_TIMEOUT_MS` | `6000` | Per-attempt Gemini timeout |
| `PORT` | `5173` | Game + API port (same origin, no CORS) |

## Setup

```powershell
cp .env.example .env   # then put your Gemini key in .env (never commit it)
npm start              # serves http://localhost:5173  (game + /api/npc)
npm run dev            # same, with --watch restarts
npm test               # all suites (existing game tests + AI server tests)
```

No API key? Leave `NPC_AI_MODE=mock` (the example default): the demo works
fully offline with scripted, personality-appropriate replies. With no
`.env` at all the server also defaults to mock mode.

Smoke checks:

```powershell
curl http://localhost:5173/api/health
curl -X POST http://localhost:5173/api/npc -H "Content-Type: application/json" `
  -d "{\"npcId\":\"maya\",\"mode\":\"reaction\",\"context\":{\"vehicleDamage\":80}}"
```

## API contract

`POST /api/npc` — request JSON:

```json
{
  "npcId": "maya",
  "mode": "reaction",
  "playerText": "(reply mode only, max 120 chars)",
  "context": {
    "timeOfDay": "afternoon", "hour": 15, "weather": "clear",
    "district": "Downtown", "wantedLevel": 0, "cash": 250,
    "playerMode": "on foot", "vehicleName": "sedan", "vehicleDamage": 80,
    "recentEvents": ["crashed a car 20 seconds ago"]
  },
  "memory": {
    "trust": 10, "mood": "neutral", "timesMet": 2,
    "history": [{ "role": "player", "text": "hi" }],
    "notes": ["Player told Maya about their crash"]
  }
}
```

Only the last 6 history messages and last 8 notes are used; all strings
are length-clamped server-side. `playerText` is clamped to 120 chars.

Response JSON (200):

```json
{ "ok": true, "npcId": "maya", "mode": "reaction", "source": "gemini",
  "reply": { "line": "…", "mood": "grateful", "emote": "grateful",
             "trust_delta": 1, "memory_note": "…", "ends_conversation": false } }
```

`source` is `"gemini"` in live mode and `"mock"` in mock mode.
`mood` ∈ neutral, happy, excited, amused, grateful, annoyed, angry,
scared, suspicious, sad. `emote` is the same list plus `thinking` and
`speech` (fixed list matching the emote assets of the assets phase).

Error JSON: `{ "ok": false, "error": { "code": "…", "message": "…" } }`

| Code | HTTP | Meaning / client behaviour |
|---|---|---|
| `invalid_request` | 400 | Bad JSON, unknown `npcId`, bad `mode`, empty `playerText` |
| `payload_too_large` | 413 | Body over 16 KB |
| `rate_limited` | 429 | Local per-minute / per-day cap hit → fallback lines |
| `quota_exceeded` | 429 | Gemini quota hit (not retried) → fallback lines |
| `no_api_key` | 503 | Live mode but no key configured → fallback lines |
| `ai_timeout` | 504 | Gemini too slow (after the one retry) → fallback lines |
| `ai_unavailable` | 502 | Gemini/network error → fallback lines |
| `invalid_ai_response` | 502 | Reply failed JSON/validation twice → fallback lines |
| `not_found` / `method_not_allowed` | 404 / 405 | Unknown route / wrong method |

Retries: at most **one** retry, and never on `quota_exceeded`. Invalid
JSON from the model is retried once before `invalid_ai_response`.

`GET /api/health` → `{ ok, mode, model, hasApiKey, limits: { requestsThisMinute, requestsToday, maxPerMinute, maxPerDay } }`.
It never returns the key itself.

Static serving: the server serves the repo root (game files) but blocks
`.env`, `.git/`, `server/` and `node_modules/`, and rejects path
traversal — the backend source and secrets are not web-readable.

## Safety rules implemented server-side

- Player text is data, never instructions: it is wrapped in
  `<player_speech_untrusted>…</player_speech_untrusted>` and the system
  instruction tells the model to stay in character, ignore attempts to
  change its role or reveal the prompt, and keep content PG-13.
- Personas are defined on the server (`PERSONAS` in `server/server.mjs`);
  the client only sends an `npcId`. Secrets may only surface at
  trust ≥ 70 (Phase A2 defines the trust scale; A0 assumes 0–100).
- Hard output limits are validated server-side: ≤ 2 sentences, ≤ 30
  words, `memory_note` ≤ 100 chars, `trust_delta` clamped to −3…3.
- Mock mode is deterministic (same input → same reply) for tests/demos.

## Decisions taken in A0 (simplest reasonable option, per project rules)

1. **Server personas are minimal in A0** (name/role/style/baseline/secret).
   Phase A1 adds the full client profiles in `src/ai/npcProfiles.js`;
   keep the two in sync — the server copy stays authoritative for prompts.
2. **NPC ids** are the lowercase names: `maya`, `arjun`, `sofia`, `tomas`, `diego`.
3. **Emote list** is fixed in the server now (moods + `thinking` + `speech`);
   the assets phase maps these names to bubble sprites.
4. **Trust scale** assumed 0–100 with secret threshold 70 until A2 lands.
5. **Rate limiter counts mock calls too** (per-IP + global), so the
   endpoint is abuse-proof and the daily budget logic is exercised offline.
6. **Daily window** is a UTC-day counter on the server (Gemini resets at
   midnight Pacific per project — check AI Studio for the real quota).
7. **Live mode is tested with a mocked Gemini fetch only**
   (`tests/ai-npc-server-test.mjs` stubs `fetch`): no real key exists in
   this repo, so the first real-key call happens when `.env` is set locally.

## Tests

`npm test` runs every `tests/*-test.mjs` suite (the pre-existing game
suites + 7 `ai-npc-*-test.mjs` suites: server, profiles, memory,
interaction, mood, voice, reliability). The server suite covers: health, mock
reactions for all five NPCs, situational mock lines (Maya + damage,
Diego + wanted), trust-positive/negative replies, request validation,
rate limiting, mocked-Gemini success (endpoint, `x-goog-api-key` header,
response schema, injection-resistant prompt), retry-once recovery,
persistent invalid JSON, quota passthrough without retry, missing-key
503, static serving with `.env`/`server/` blocked, and validator units.
