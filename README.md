# CITY LIFE

![JavaScript](https://img.shields.io/badge/JavaScript-Vanilla%20ES%20Modules-f7df1e?style=flat-square)
![Canvas](https://img.shields.io/badge/Rendering-HTML5%20Canvas%202D-0e7c66?style=flat-square)
![Dependencies](https://img.shields.io/badge/Dependencies-Zero-brightgreen?style=flat-square)
![Server](https://img.shields.io/badge/Backend-None%20needed-blue?style=flat-square)

**A top-down open-world city in your browser** — drive, drift, explore on foot,
run businesses, outrun the police, or just watch the city breathe. Built with
vanilla JavaScript and Canvas 2D over a deterministic 320×224-tile procedural
city: signalized traffic that queues and flows, 37+ pedestrian NPCs with
identities and routines, helicopters overhead, a beach shoreline, dynamic
weather, and a full economy — no engine, no framework, no backend.

![Driving through the city](docs/screenshots/hero-city.jpg)

## Play it

**Fastest way:** open **`CITY-LIFE-standalone.html`** in any modern browser —
double-click it, no server needed. Everything (code, styles, all 261 images)
is embedded in that one file (~5.9 MB). Copy it anywhere and it just runs.

**From source** (ES modules need HTTP):

```powershell
npm start              # game + AI backend at http://localhost:5173
# then open http://127.0.0.1:5173/ in your browser
```

## Screenshots

### Sunset Beach
![Sunset Beach — curved shoreline, boardwalk, surf and aircraft shadows](docs/screenshots/beach.jpg)

### Night rain
![Night rain — wet roads, headlights, storm-dark sky](docs/screenshots/night-rain.jpg)

### Detonation
![Car explosion — beat a car to 100 damage and it blows, with splash and chain reactions](docs/screenshots/explosion.jpg)

## What's in the city

### A living simulation
- **Deterministic city** (seeded): 320×224 tiles — Downtown, Residential,
  Industrial, Entertainment, a central park, waterfront beach — 600+ buildings
  with facades, signs and rooftops, all road-connected.
- **56 vehicles** (40 ground + 16 aircraft) with per-model mass, speed,
  braking and handling; mass-aware collisions throughout.
- **Cinematic day/night**: dawn/dusk grading, headlights at night; **weather**
  that rolls in on its own — rain, storms with thunder flashes, and morning
  fog — with wet-road sheen that dries after the rain passes. Rain slows
  traffic, thins the crowds, and rattles off the procedural audio (rain hiss,
  wind, birdsong in the park, traffic hum downtown).

### Traffic, police & skies
- Lane-based left-hand traffic driven by IDM car-following, per-driver
  profiles (calm → fast), 39 signalized junctions with stop lines, queues and
  reservations, corner-aware turn paths, and stuck-vehicle recovery — cars
  never teleport and the population recycles off-screen.
- **Wanted system**: heat builds from collisions and reckless driving;
  patrols spot you, pursuits escalate through police cars, helicopters and
  military response at higher star levels — then disengage cleanly.
- Aircraft circle at real altitudes with banked turns and displaced shadows.

### On foot
- Climb out anywhere (`E` when slow), then walk or sprint (stamina!) through
  the city with full sprite animation, collision, and interaction prompts.
- Enter **any** stopped civilian car — identified by name and plate — and
  drive it away; your own car waits where you left it.

### Businesses & places
27 designated locations with their own hours and services: **gas stations**
(real fuel gauge + prices), **garages** (repair, paint, engine/tire/nitro
upgrades, storage), **hospitals**, **restaurants**, **shops**, **dealerships**
(preview before you buy), **safehouses** (save/sleep), **parking lots**
(store/retrieve vehicles), and **police stations** (patrol duty, pay fines).
Closed shops refuse entry after hours.

### Missions, story & random events
- A **6-chapter story** (First Wheels → Fuel Money → Downtown Courier → Beach
  Run → Wheels of Your Own → The King's Route), generated **delivery, taxi,
  street-race, time-trial, collection, exploration, timed, district and event**
  missions from structured templates — progression-gated, distance-validated,
  and trained not to repeat itself. An optional provider hook exists, but the
  game never depends on any external API.
- **Random world events**: traffic jams that spawn ahead of you, breakdown
  assists with blinking hazards, pop-up street races, rare-vehicle sightings,
  emergency callouts, storm cells, fog banks and road incidents — chosen by
  district, time of day, weather, progression and what's nearby.
- **Time trials** (`T`): checkpoint circuits with countdowns and best-lap
  records; **patrol duty** at police stations for steady cash.

### Economy, progression & your garage
- One **central ledger** for every dollar: mission income, fuel, repairs,
  upgrades, fines, vehicle sales — all reason-labelled and auditable.
- **XP and levels** (Newcomer → Icon), 10 achievements, 24 hidden cash
  stashes, first-visit district discoveries.
- **Vehicle ownership**: a persistent registry (plate + VIN per car) — buy
  from dealerships (models unlock as you complete missions), repaint, tune
  engine/tires/nitro, track damage/fuel/odometer per car, store it at any
  garage/safehouse/parking lot, sell it when you're done.
- **Damage that escalates**: smoke past 35, flames past 65, and at 100 the
  car **detonates** — fireball, shockwave, splash damage, chain reactions.
  Beat on your own car until it blows and you're on foot next to the wreck
  until a garage puts it back together.

### Persistence
Three **save slots** (safehouse panel + pause menu) with versioned,
checksummed envelopes, automatic backup recovery, legacy-save migration and
an IndexedDB snapshot archive — cash, garage, story, achievements,
collectibles and best laps all survive between sessions. Settings (volumes,
radio station, key remaps, accessibility toggles) persist separately.

## Controls

| Input | Action |
| --- | --- |
| `W` / `↑` · `S` / `↓` · `A` / `←` · `D` / `→` | Drive / walk |
| `Shift` | Nitro (driving) · Sprint (on foot) |
| `Space` | Handbrake / drift |
| `E` | Enter / exit vehicle · interact with doors & businesses |
| `G` | Respond to a nearby main NPC (Maya/Arjun/Sofia/Tomas/Diego) |
| `V` (hold) | Hold-to-talk voice reply to an NPC |
| `N` | Next radio station |
| `T` | Time trial start / abort |
| `R` | Reset car (or return to your car on foot) |
| `P` / `Esc` | Pause |
| `M` | Mute |
| `F3` | Debug overlay |

All bindings are remappable in **Settings** (pause menu), along with volume
sliders, screen-shake and reduce-flashing toggles, and quality modes.
Cheats (type while driving): `LEAVEMEALONE` clears wanted, `OHHELLNO` drops
one star, `HIGHWAY` spawns a parked vehicle on the nearest road beside you.
Your car's top speed is capped at 100 km/h (nitro just gets you there faster).

## Architecture

Plain ES modules, no build step for development; `Game` is the composition
root wiring hook-based systems together (`src/game.js`). Highlights:
`src/traffic/` (population director, IDM simulation, signals, tiers),
`src/gameplay/` (missions framework + generator, economy ledger,
progression, weather, random events, save system), `src/player/`
(character + mode controller, kept separate from vehicle physics),
`src/rendering/` (cached tiles, y-sorted world, weather/headlight passes).
See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for the full system map.

The single-file build is generated, not hand-maintained:

```powershell
node tools/build-single-html.mjs   # writes CITY-LIFE-standalone.html
```

## Testing

Headless Node suites cover the whole game — traffic simulation and signals,
10-minute population runs, NPC behaviour, on-foot gameplay, locations,
missions, ownership, weather/economy, events, persistence and explosions.
All 33 suites run with one command:

```powershell
npm test               # runs every suite in tests/ (game + AI NPC)
```

## Known limitations

- **Vehicle possession** runs the stolen car on your car's physics body
  (synced back each frame; your car is restored on exit). Documented in
  `docs/ARCHITECTURE.md` rather than redesigned — your parked car isn't
  rendered at its spot while you drive someone else's.
- Business **interiors are service panels** over the world, not separate
  interior maps.
- Signals cover main-road junctions; local ones are reservation-yielded.
- One living-city junction-overlap assertion is known-flaky under random
  seeds (passes on re-run) — recorded in `docs/ARCHITECTURE.md`.
- **AI NPCs:** live Gemini replies need the Node server + a key in `.env`
  (`npm start`). The standalone HTML and any server/network failure run
  the same NPCs on local fallback lines instead (panel shows
  `AI FALLBACK`), so the feature degrades rather than breaks. Voice
  input needs Chrome/Edge speech recognition; TTS works more widely.

## Hackathon: AI NPC conversation system

Five named NPCs — **Maya** (paramedic, hospital), **Arjun** (street
vendor, market), **Sofia** (tourist, beach), **Tomas** (mechanic,
garage), **Diego** (police officer, station) — each wearing their own
named character sheet (only they spawn with those faces) — notice the player first
(emote bubble), then react in a frosted-glass panel (bottom-right, game
visible behind it). Press `G`, give one typed or spoken line, and they
reply in character with a mood — remembering trust, past chats and what
you did (crashes, fines, wanted level, weather). No chat log: only the
current exchange, ever.

```
Browser game (src/ai/)                 Node server (server/server.mjs)
  npcInteraction + npcPanel  ──POST /api/npc──►  persona prompt + limits
  npcMemory / contextBuilder                    │ x-goog-api-key
        ▲                                       ▼
        └────────── structured reply ──── Gemini generateContent
                 {line, mood, emote,     (or scripted mock replies)
                  trust_delta, …}        fallback lines if anything fails
```

Setup (Node 22+, no dependencies to install):

```powershell
cp .env.example .env   # add GEMINI_API_KEY from Google AI Studio
# in .env: NPC_AI_MODE=live   (or leave "mock" for fully offline scripted replies)
npm start              # game + AI backend at http://localhost:5173
npm test               # every suite (game + AI, Gemini mocked in tests)
```

- **Controls:** approach a main NPC (gold minimap marker) → `G` respond
  (remappable) → type or **hold `V`** → `Enter` sends, `Esc` cancels.
- **Safety/resilience:** key server-side only; player text is untrusted
  data in the prompt; 10 s client timeout, per-minute/per-day caps, one retry;
  standalone/no-server play falls back to local lines (`AI FALLBACK`).
- **Voice:** hold `V`/MIC to talk (Chrome/Edge recognition), NPCs speak
  back in distinct voices (Settings: voice input, TTS, volume, auto-send).
- Full contract, verified Gemini free-tier notes and phase log:
  [`docs/AI-NPC-SYSTEM.md`](docs/AI-NPC-SYSTEM.md). Stage script:
  [`docs/DEMO-SCRIPT.md`](docs/DEMO-SCRIPT.md).

## Credits

- 128 Seamless Pixel Textures © 2026 OneHex / RetroSFX Lab — see
  `ASSETS/textures/LICENSE.txt`.
- Trees: Blackland tree pack — see `ASSETS/sprites/trees-blackland/COPYING`.
- Vehicles, characters, beach strip and FX atlases: supplied/procedural art
  for CITY LIFE (see `ASSETS/`). Audio is 100% procedural Web Audio.
