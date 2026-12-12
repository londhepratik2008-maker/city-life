# CITY LIFE Architecture & Audit Record

## Master World Expansion (Parts 1–2: baseline + asset policy, no map changes yet)

- Part 1 baseline reconciled (623 buildings real; "2,634 footprints" unverifiable in
  repo; no chunk system — spatial buckets only; service inventory verified).
- Part 2 (`docs/ASSET-REGISTRY.md`, `src/world/reservations.js`): absolute
  asset-availability policy — never invent missing structures; 7 reserved empty
  plots (RES-01 airport … RES-07 subway interior) recorded with the missing asset
  each requires. Verified by `tests/master-expansion-assets-test.mjs`.
- Parts 3–4 (`docs/WORLD-EXPANSION-PLAN.md`, `src/world/worldSpace.js`,
  `districtRegistry.js`, `chunkStore.js`): the 16,384² target is adopted as a
  sparse chunked space (64-tile chunks); the existing city stays verbatim at
  local coords, anchored at expanded (1688,1720). Only the 30 core chunks are
  materialized (tile-verbatim, sparse-null elsewhere) — the live engine still
  uses the contiguous World. 11 sectors registered with provisional source
  rects preserved; core sector rect = actual city. No sector content generated
  yet. Verified by `tests/master-expansion-world-test.mjs`.

## Classic Expansion (Stage 0 plan → implemented, verified in browser + tests/classic-expansion-test.mjs)

- **Hybrid score/story:** `PlayerProgression.scoreFor(missions, storyDone)` derives one
  score from XP + missions + collectibles + transit counters (`taxiFares/busRides/
  trainRides/subwayRides`, persisted via existing counters serialize/load). HUD chip
  shows `N PTS`. New achievements: first_fare, regular_rider, rail_fan, score_5000.
  District *unlock gating* was deliberately not added (districts stay tracked, not gated).
- **Collectibles:** renderer now draws the sliced 8-frame coin sheet
  (`ASSETS/sprites/collectibles/coin_sheet.png`, manifest `coinSheet`) with the
  procedural gold box as fallback. System unchanged (24 deterministic stashes).
- **Taxi passengers:** `PedestrianManager` gained passenger APIs
  (`spawnPassengerAt/boardPassenger/dropPassenger/releasePassenger`, `RIDING` state,
  recycling-exempt). `MissionSystem` hooks (`passengerService`) spawn a waiting NPC at
  taxi pickup, board on arrival while driving, drop at dropoff; cleanup on fail/complete.
- **Bus routes:** `gameplay/busRoutes.js` — kinematic buses (`bus_blue`, catalog dim
  `bus`, weight 0 = never randomly spawned) loop the 4 bus-stop props over real
  `RoadGraph` paths, dwelling 4s per stop. Ride as passenger from the stop panel
  (`Game._ride`), or enter & drive the bus for per-stop bonuses. `callBus` brings the
  nearest bus to your stop.
- **Radio:** dial expanded to VIBE FM / ROCK FM / CLASSIC FM / HITZ FM / NEWS RADIO
  (sequencer modes incl. news blips) + Off; fictional DJs (`djLine()`) + ident jingles
  on switch; station index persists as before (old index 2 = Off is superseded — the
  saved index now selects within the longer dial). Logo art sliced to `ASSETS/ui/logos/`
  (stored, not yet rendered in HUD). No audio files were added.
- **Lighting phases:** `lightingAt` also returns `noon/sunset` factors + named `phase`
  (`morning/noon/afternoon/sunset/dusk/night/dawn`); Game tint crossfades noon glare,
  sunset fire, dusk violet; street lamps get a night glow pass in the renderer;
  weather chip shows the phase (`NOON · CLEAR 25°`).
- **Surface rail:** `world/railway.js` lays one deterministic double-track corridor
  (chosen row removed **0 buildings** on the current seed) with 4 stations; road
  crossings keep ROAD tiles (variant 7 in TileFactory) so traffic/graphs stay
  continuous; orphaned trackside sidewalks become promenade plazas.
  `gameplay/railManager.js` runs 2 scheduled trains (decelerate/dwell/wrap) drawn
  from `ASSETS/sprites/trains/train_cars.png`; boarding via railStation panel,
  alight with E (nearest station). Minimap base is repainted with the line; HUD
  draws bus/train blips.
- **Subway:** entrances at 3 parking lots (`subwayEntrance` locations); panel rides
  teleport between entrances for $5 (panel-scene precedent — no underground map).
- **Bugfix pass (recheck):** (1) possessing a live car now clears the previous
  car's `wrecked` flag (it zeroed `_burnFuel` input — "enter other car but can't
  drive it" after a detonation); ride sync uses the character only (PlayerCar
  x/y are getter-only). (2) Detonated vehicles can never drive: central guard in
  `TrafficVehicle.update` + military manager guard. (3) Junctions: band-row
  decisions are N/S-only (`chooseNextHeading`), route-mode HOLD recovery prevents
  sidewalk circling, and a 28s signal deadlock breaker in `TrafficVehicleAI`
  bounds signal freezes (max legitimate red is 26s).
- **Assets processed (PIL keying/slicing, originals untouched):**
  `sprites/vehicles/bus_blue.png` (40×84), `sprites/trains/train_cars.png` (720×44),
  `sprites/collectibles/coin_sheet.png` (8×56px cells), `sprites/props/bus_shelter.png`,
  `ui/logos/*.png`. All panel crops remain non-transparent reference art; trains are
  horizontal-only (no curves/vertical tiles yet).
- **Known expansion limits:** trains don't physically collide with road traffic
  (schedule visuals + rideable); bus is possessable with car-sized PlayerCar physics
  body (may clip corners — dual-body redesign still deferred, see below).

## System map (actual, as built through Phase 15 + Classic Expansion)

```
src/core        config, math, rng
src/world       cityGenerator, districts, tileTypes, buildingStyles, world (spatial indices)
src/rendering   renderer, tileFactory, buildingRenderer, propSprites, camera
src/physics     vehiclePhysics (PlayerCar body only)
src/player      playerCar (facade), playerCharacter, playerController (mode machine)
src/traffic     TrafficManager -> VehicleSpawnDirector/SpawnManager/Cleanup (population)
                TrafficSimulation (AI brains, signals, queues, tiers, grid)
                TrafficVehicle (lane navigation + turn paths), LaneFollowing
                PedestrianManager (NPC identities/routines/reactions/blocked-avoidance)
                IncidentManager, airTrafficManager, vehicleCatalog (40 ground + 16 air defs)
src/police      WantedSystem facade (WantedResponseManager), PoliceManager (route pursuits),
                ResponseDirector (budgets: police/military ground + aircraft)
src/gameplay    MissionManager (legacy delivery engine)
                MissionSystem (Phase 9 framework: delegates delivery + RaceManager)
                missionGenerator + missionTemplates + storyMissions (6 chapters)
                RaceManager (time trials), PatrolDuty (station patrols)
                randomEvents (Phase 13 world activities director)
                locations (Phase 8 designations), weatherManager (Phase 11),
                economy (central ledger), progression (XP/achievements),
                collectibles, vehicleOwnership (Phase 10 registry)
src/npcs        NpcCatalog (appearances, personalities, density, dialogue)
src/audio       engineAudio (vehicle SFX), ambientAudio (rain/wind/birds/thunder),
                radioManager (procedural stations)
src/ui          hud (+ weather chip, level, tutorial card), settingsPanel
src/effects     skidMarks, smokeParticles, impact sparks (EffectsManager)
src/input       inputManager (named actions; bindings injectable/remappable)
src/gameplay/saveSystem.js + saveDatabase.js (Phase 14 persistence)
```

Communication is mostly direct calls from `Game` (the coordinator) into
systems, plus small hook objects (`onNotify`, `onMissionEvent`,
services in WorldActivityManager). There is no event bus; `Game.js` is
the composition root and intentionally the only place that knows all
systems. Known debt: `Game.js` is large (~1600 lines) — wiring, not
logic. New systems were added as separate modules with injected hooks
rather than growing Game logic, which is the pattern to keep.

## Audit summary (Phase 14/15 read-only audit, pre-implementation)

Runtime-verified healthy (browser + suites): boot with zero console
errors, 60 FPS, traffic/pedestrian lanes (0 vehicles or peds ever on
solid tiles in soak sampling), signal compliance (0 violations in
10-min sims), population caps and recycling, police pursuit lifecycle,
aircraft circuits, NPC navigation/crossings, mission state machines,
save/load round-trips.

Accumulated technical debt found by audit and addressed in Phase 14/15:
single-key save with merge writes from multiple owners (race best lap,
mute, safehouse) → replaced by slot envelopes; no settings persistence
→ SettingsPanel + validated settings; no music → RadioManager; no
onboarding → TutorialManager; camera shake/flashing had no
accessibility gates → settings toggles.

## Known limitations (recorded, not yet redesigned)

1. **Vehicle possession body-swap.** Driving a traffic vehicle runs it
   on the PlayerCar physics body, synced back onto the TrafficVehicle
   each frame; your own car body is restored to its pre-possession
   parking spot on exit (fixed in Phase 10 audit). While possessed,
   your parked car is not rendered at its spot. A dual-body design
   (independent physics per owned car) would remove the illusion risk
   entirely; deliberately deferred — documented here per Phase 14
   instructions instead of redesigning mid-flight.
2. **Living-city + phase6-traffic sampling asserts made deterministic
   (bugfix pass).** Per-district/traffic on-road ratios and the E/F overlap
   check straddled their thresholds under random seeds (observed
   93.9–99.2% swings). Both suites now run under a seeded RNG (42,
   verified green), so these metrics are reproducible; the underlying
   stochastic variance in free traffic remains by design.
3. **Interiors are panel scenes** (Phase 8+): functional locations
   open service panels over the world rather than separate interior
   maps. Deliberate scope choice, revisit only with interior maps.
4. **Embedded-browser frame cap**: the in-app test browser throttles
   rAF (~45 FPS via the timer fallback in Game._scheduleNext); normal
   browsers run at vsync (60 FPS observed). Auto-quality DPR scaling
   (Phase 15) mitigates low-end devices.
5. **Phase 4 pursuit on-road metric — real bug fixed (bugfix pass).**
   Root cause: `TrafficVehicle`'s sustained-off-road recovery only ran in
   free-drive mode, so routed cruisers could circle sidewalks indefinitely
   (pure-pursuit rolling target never converges from a parallel sidewalk;
   samples dipped to 43–69% in bad runs, incl. pre-expansion baseline).
   Route mode now HOLDs on the nearest waypoint after >0.75s off-road until
   back on road — steady-state distribution tightened to 87–99%. The test
   also moved to the shipped 320×224 world (its legacy 208×148 world put
   the rail band exactly on the mock player's row) with a seeded RNG;
   threshold is steady-state >80% post-warm-up, `solidCentre === 0` hard.

## Persistence format (Phase 14)

- Slots 1–3: `citylife-save-slot-<n>` envelopes
  `{version:2, savedAt, checksum, data}` + `.bak` rotation.
- `citylife-settings`: validated settings object (volumes, toggles,
  quality, active slot, key overrides, tutorial flag).
- Legacy `citylife-save-v1` migrates into Slot 1 on first load.
- IndexedDB (`city-life` DB, `snapshots` store) archives full slot
  snapshots (newest 5 per slot) when available; localStorage remains
  the synchronous boot source. All IndexedDB paths are no-ops when
  unavailable.

## Extension points (future, not implemented)

Multiplayer/leaderboards would attach at Game's coordinator level
behind the same system hooks; radio stations are data rows in
`RADIO_STATIONS`; NPC conversation already has a provider seam
(`setConversationProvider` in NpcCatalog); mods/replays/map editor
have no hooks yet beyond the standalone build tool
(`tools/build-single-html.mjs`).
