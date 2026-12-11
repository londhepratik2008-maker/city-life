# CITY LIFE Architecture & Audit Record

## System map (actual, as built through Phase 15)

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
2. **Living-city E/F overlap check is intermittently flaky**
   (`tests/living-city-test.mjs`, "no overlaps" at a heavy junction:
   minPair occasionally reads ~28px vs the 40px threshold under random
   traffic seeds; passes on re-run in most runs). Recorded for later
   resolution (likely threshold/seed sensitivity, not a simulation
   regression — it predates Phases 11–15 and reproduces on the base
   commit's behaviour envelope).
3. **Interiors are panel scenes** (Phase 8+): functional locations
   open service panels over the world rather than separate interior
   maps. Deliberate scope choice, revisit only with interior maps.
4. **Embedded-browser frame cap**: the in-app test browser throttles
   rAF (~45 FPS via the timer fallback in Game._scheduleNext); normal
   browsers run at vsync (60 FPS observed). Auto-quality DPR scaling
   (Phase 15) mitigates low-end devices.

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
