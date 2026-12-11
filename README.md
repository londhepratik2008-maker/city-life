# CITY LIFE — Phase 6

A browser-based, top-down open-world driving game built with HTML5 Canvas 2D and
vanilla JavaScript ES modules. No engine, framework, build step or backend —
just open the page and drive.

The city is a living simulation: 40 different ground vehicles cruise a
five-district road network with per-model physics, helicopters and planes circle
overhead at different altitudes, police give chase when you cause trouble,
delivery jobs and time trials give you something to do, and a procedural audio
engine scores the whole thing.

## Quick start

ES modules must be served over HTTP (opening `index.html` from the file system
will not work). From the project root:

```powershell
python -m http.server 8123 --bind 127.0.0.1
```

Then open <http://127.0.0.1:8123/>. Any static file server works equally well.

## Controls

| Input | Action |
| --- | --- |
| `W` / `↑` | Accelerate |
| `S` / `↓` | Brake, then reverse |
| `A` / `←` | Steer left |
| `D` / `→` | Steer right |
| `Space` | Handbrake — hold while steering to drift |
| `Shift` | Nitro boost (drains the nitro bar) |
| `T` | Start / abort the time trial |
| `R` | Reset car to spawn |
| `Esc` / `P` | Pause |
| `M` | Mute / unmute |
| `F3` | Toggle FPS / frame-time readout |

Cheats (type while driving): `LEAVEMEALONE` clears the wanted level;
`OHHELLNO` lowers it by one star.

On-screen HUD: district chip and banner, speedometer and gear, nitro bar, drift
tag, wanted stars, cash, mission tracker, race timer, minimap with player,
police and aircraft blips, and toasts for events.

## Feature tour

### Phase 1 — the city

- 320 × 224 tiles (10240 × 7168 px) at 32 px per tile — expanded from the
  original 208 × 148 layout; every coordinate (roads, park, beach, districts)
  scales proportionally from the reference design, so all systems cover the
  whole city. Generated deterministically
  from seed `0xc17f2026`.
- Four connected districts — Downtown, Residential, Industrial and Entertainment
  — plus a central park and a coastal beach, linked by a ring road and a central
  crossroad. Every road tile is reachable and every district network is
  connected.
- 623 generated buildings (towers, offices, glass blocks, houses, apartments,
  warehouses, factories, shops, venues) with facades, signs and shingled roofs.
- Animated beach with surf, foam, depth-tinted water, boardwalk and pier.
- Damped follow camera with velocity look-ahead and world clamping, integer
  world offsets for crisp pixels, y-sorted props and car.

### Phase 2 — driving, drifting and effects

- Momentum-based arcade physics: world-space velocity plus heading, split into
  forward/lateral components each step.
- Progressive engine with torque falloff, strong brakes, seamless reverse.
- Surface-aware grip and drag (asphalt, grass, sand, dirt, plaza).
- Speed-sensitive steering with smoothed yaw, handbrake drifts with preserved
  momentum and counter-steer recovery.
- Wall collision resolved per axis with a small restitution bounce and
  anti-stuck logic, so you slide along walls instead of sticking.
- Pooled skid marks (720 segments, 7.5 s fade) and tyre smoke (180 particles).
- HUD drift tag and live telemetry.
- Physics runs in fixed substeps of ≤ 1/120 s (up to 12 per frame), so handling
  is frame-rate independent.

### Phase 3 — HUD, minimap and atmosphere

- Camera-relative minimap with viewport rectangle, district colouring, mission
  marker, police and aircraft blips.
- Speedometer with gear indicator, nitro gauge, district entry banners.
- Sunset atmosphere: warm directional light, long shadows, palette grading.
- Render culling and cached tile canvases keep the frame under ~5 ms.

### Phase 4 — wanted, police, missions and economy

- **Wanted system**: heat accumulates from incidents (traffic contact, reckless
  driving), decays only after a grace period with no new events and no police
  detection. Five star levels.
- **Police AI**: patrol cars drive the road graph; they spot you by line of sight
  within 360 px, switch to detection then pursuit, and chase using A* routes
  with corner-aware braking. Dispatched units head straight for your area.
  They queue behind you, separate from each other, and disengage when the
  wanted level clears.
- **Missions**: delivery contracts — pick up a package, drive it to a drop-off
  before the timer expires for cash.
- **Economy**: starting cash, mission rewards, HUD wallet.
- **Cheats**: `LEAVEMEALONE` clears the wanted level; `OHHELLNO` drops one star.

### Phase 5 — audio, time trial, menus and persistence

- **Procedural audio** (Web Audio, no sample files): speed/pitch-mapped engine,
  tyre skid noise, nitro whoosh, impact thuds, siren wail for police, UI blips.
  Mute toggle persists.
- **Time trial**: `T` builds a checkpoint circuit around the city; countdown,
  live timer, checkpoint tracker, best-lap record.
- **Menus**: start screen, pause menu, sound toggle, credits; game pauses on
  `Esc`/`P` and on tab blur.
- **Persistence**: best lap and mute state are saved to `localStorage` and
  merged safely with defaults.

### Phase 6 — vehicle pack, real traffic and skies

**56 supplied vehicles implemented in-game** (40 ground + 16 aircraft), all
sliced from the provided sprite sheets, black background flood-filled to
transparency, auto-cropped and scaled to game size.

- **Per-model ground physics**: every model has its own mass, top speed,
  acceleration, braking and turn rate in `src/traffic/vehicleCatalog.js`. Trucks
  and vans are heavy, slow to stop and steer wide; sports cars and supercars are
  light and darty. Collision footprints (`halfWidth`, `halfLength`,
  `collisionRadius`) differ per body style.
- **Mass-aware interactions**: vehicle-vehicle separation splits the push by
  inverse mass, so a supercar is shoved aside by a truck, not the other way
  round. Hitting the player transfers momentum scaled by mass.
- **Denser traffic**: up to 52 vehicles downtown (was 26), a spawn every 0.7 s
  with burst filling, and district density multipliers. Cars spawn just outside
  the viewport and drive in, never on top of each other or the player.
- **Weighted variety**: 37 ground models appeared over a 10-minute run; police
  liveries are reserved for police.
- **Aircraft**: 16 helicopters, biplanes, twin props, fighters, airliners and a
  jet fly continuous circuits above the city with their own flight model —
  speed, banked turns, altitude bands, bobbing and helicopter hover. They cast
  displaced, altitude-scaled shadows and are y-sorted by altitude so planes pass
  over helicopters. Purely ambient: they never collide with cars or the player.
- **Police fleet**: cruisers, interceptors and SUVs drawn from the supplied
  police art, keeping the flashing lightbar overlay.
- **Minimap**: aircraft show as hollow white diamond blips next to the red/blue
  police blips.

## The traffic system in detail

Navigation is tile-based and left-hand-traffic. Each car tracks a heading and a
lane tile; the manager supplies the nearest same-lane leader speed, and the car
follows it while sweeping corners with a speed-scaled turn rate. Route-following
police additionally use A* with corner flags and early corner braking.

Key rules:

- Every centre must stay on a road tile; centre checks and footprint checks are
  both enforced when moving.
- Spawns validate the lane tile, a clear run of two tiles ahead, a free-space
  radius around neighboring cars and the player, and an off-screen ellipse band
  so cars enter from outside the frame.
- Separation is a safety net after movement: it resolves overlaps by inverse
  mass and refuses to push a car onto a solid tile or off the asphalt.
- The player acts as a leader too, so traffic queues behind a parked car instead
  of ramming it. If a civilian does bump a stationary player, the car stops and
  the player is not displaced or blamed (no wanted level for being rear-ended).

## Project structure

```
index.html                     page shell, HUD markup, menus
styles/main.css                HUD, menu, loading and race styles
src/
  main.js                      asset load + bootstrap + loading fade
  game.js                      game loop, wiring, actions, debug API
  core/
    config.js                  world, player, traffic, air, police, race tuning
    math.js                    clamp / lerp / damp helpers
    rng.js                     deterministic seeded RNG
  assets/
    assetManifest.js           semantic keys -> file paths (incl. 56 vehicles)
    assetLoader.js             concurrent image loading + missing fallbacks
  traffic/
    vehicleCatalog.js          per-model physics, dims, spawn weights, police
    trafficVehicle.js          civilian car simulation, collision, pool reset
    trafficManager.js          leader following, separation, player collision
    TrafficSimulation.js       per-frame driving decisions + compliance stats
    TrafficVehicleAI.js        driver brain (IDM cap, signals, yellow latch)
    TrafficPerception.js       nearest-leader sensing (staggered by reaction)
    CarFollowingModel.js       IDM-lite following + calm/normal/impatient/...
    LaneFollowing.js           lane geometry + stop-line/junction math
    IntersectionManager.js     junction occupancy + entry reservations
    TrafficLightManager.js     two-phase signals (22s/3s/1s, conflicting never green)
    TrafficQueueManager.js     per-approach queues at signals
    TrafficRecoveryManager.js  unsticks blocked vehicles without teleporting
    VehicleSpawnDirector.js    controls the full civilian population
    VehicleSpawnManager.js     vehicle object pool (reserve/place/release)
    SpawnPointManager.js       ahead-biased candidates + camera radii
    SpawnValidator.js          lane/footprint/intersection/visibility checks
    VehiclePopulationManager.js  registry + per-category counters
    VehicleCleanupManager.js   DISTANT marking + protected-aware recycling
    DistrictDensityManager.js  district/wanted density scaling
    TrafficSpawnConfig.js      radii, caps, intervals, density tuning
    SpatialGrid.js             uniform grid for nearby-vehicle queries
    TimeOfDayManager.js        population clock (morning/evening/night shaping)
    PopulationDashboard.js     unified dashboard snapshot (all systems)
    airVehicle.js              aircraft flight model (bank, altitude, hover)
    airTrafficManager.js       ambient air spawn / recycle around the camera
  police/
    ResponseDirector.js        central response controller (budgets/gates/spawns)
    WantedResponseManager.js   event-driven crime façade over WantedSystem
    ResponseBudget.js          per-level budgets, eligibility, weights, cooldowns
    ResponseVehicleRegistry.js response vehicle records + pursuit lifecycles
    PursuitLifecycle.js        REQUESTED→…→RECYCLED states + police-state mapping
    PoliceSpawnManager.js      weighted ground-police kind choice (gate)
    MilitarySpawnManager.js    military ground response (route pursuit/disengage)
    AircraftSpawnManager.js    police/military helicopter follow + exit AI
  gameplay/
    wantedSystem.js            heat, star levels, decay
    policeManager.js           patrol/search/pursuit AI, dispatch, separation
    roadGraph.js               road index, snapping, A*
    missionManager.js          delivery contracts
    economy.js                 cash and rewards
    raceManager.js             time-trial circuit, checkpoints, best lap
    saveData.js                localStorage merge
  audio/engineAudio.js         procedural Web Audio engine + effects
  input/inputManager.js        named keyboard actions
  physics/vehiclePhysics.js    reusable arcade vehicle model
  player/playerCar.js          player facade, rendering/effect telemetry
  effects/
    effectsManager.js          owns skid marks + smoke
    skidMarks.js               pooled fading skid segments
    smokeParticles.js          pooled smoke particles
  world/
    tileTypes.js               TileType / Zone enums
    districts.js               district definitions
    buildingStyles.js          building style palettes
    cityGenerator.js           terrain, roads, districts, park, beach, props
    world.js                   tile queries, collision, spatial indexes
  rendering/
    camera.js                  smooth follow + world/screen conversion
    tileFactory.js             cached tiles, asphalt, markings
    propSprites.js             tree/palm/vehicle sprites + procedural props
    buildingRenderer.js        facades, signs, rooftops
    renderer.js                ground, markings, buildings, y-sorted props,
                               ground vehicles, aircraft, effects
  ui/hud.js                    location, speed, gear, nitro, wanted, cash,
                               mission, race, minimap, FPS
ASSETS/
  sprites/vehicles/            56 transparent PNGs sliced from supplied sheets
  sprites/                     player car, palms, trees, props
  textures/32px/               tile pack in use by the game
  tilesets/                    texture atlas
  beach/                       beach shoreline strip (+ .aseprite source)
  32px/ 64px/ atlas/ preview_4x/  original texture-pack folders
  images/                      FX frame sequences (explosion/hit/muzzle/rocket)
  trees-blackland/             original tree pack (in-game copy under sprites/)
  trees_and_bushes_pack/       bush/tree source pack
  fx/                          loose FX sheets (fire, explosions, teleporter...)
  source-images/               supplied reference photos/sheets
tools/generate-sprites.mjs     rerunnable PNG generator for generated sprites
```

## Dynamic vehicle population

A centralized **VehicleSpawnDirector** controls the entire civilian
population (individual vehicles never spawn their own successors):

- **Radii** (from the live camera viewport, in screen widths): spawn
  **1.5**, active **2.0**, cleanup **3.0** — spawns happen off-screen in the
  annulus, 65% of candidates biased ahead of the player's heading.
- **Lifecycle**: REGISTERED → ELIGIBLE → SPAWN REQUESTED → VALIDATION →
  ACTIVE → DISTANT → RECYCLED (pooled). Vehicles are object-pooled and
  fully reset on reuse; only off-screen civilians beyond the cleanup
  radius recycle — police (pursuit) and mission-critical vehicles are
  `protected` and exempt.
- **Targets**: visible 8–14, nearby 18–26, soft cap **30**, absolute cap
  **36**, scaled by district density (Downtown 1.0, Entertainment 0.85,
  Residential 0.55, Industrial 0.40, Outer 0.25) and wanted level.
  Spawn attempts run every 2–5 s at full population, faster when far
  below target; every candidate passes SpawnValidator (lane, footprint,
  intersection, occupancy, ahead/behind gaps, player distance, visibility).
- **Debug**: press `F3` in game (or read `stats().phase6.spawn`) for radii
  rings, population by category, attempts/rejections by reason, pool stats.

## Traffic simulation & signals

Civilians now drive under a full simulation layer (separate from rendering):

- **Car following**: IDM-lite model (desired speed, dynamic gap from
  headway/min-gap, comfortable vs emergency braking) — speeds are caps fed
  into each vehicle's own accel/brake limits, so nothing changes instantly.
- **Driver profiles**: calm / normal / impatient / cautious / fast, rolled
  per spawn, modifying desired speed, gaps, acceleration, braking and
  perception reaction delay (snapshot refresh is staggered per driver).
- **Traffic lights**: 39 signalized intersections (those on main roads),
  two-phase NS/EW with 22 s green / 3 s yellow / 1 s all-red (configurable
  in `CONFIG.traffic.signals`); conflicting directions are never green
  together. Signal heads are drawn at each controlled corner.
- **Stop lines & queues**: approaching vehicles brake smoothly to the line
  on red (yellow uses a latched stop/go decision based on comfortable
  stopping distance), queue behind the leader, and discharge on green in
  order. Junction entry is reservation-checked against perpendicular
  occupants. Compliance is counted live (`stats().phase6.simulation`).
- **Recovery**: vehicles stuck while not legitimately stopped reroute at
  the next decision tile or reverse out — never teleported.

Simulation numbers are tuned per-driver in `CarFollowingModel.js`
(`DRIVER_PROFILES`) and signal timings in `src/core/config.js`
(`traffic.signals`).

## Wanted response & special vehicles

A **ResponseDirector** layers escalating emergency response over the
existing wanted/police systems (which it does not replace):

- **Crime façade**: `WantedResponseManager.reportCrime(type)` maps named
  crimes (trafficCollision, recklessDriving, propertyDamage, vehicleTheft,
  restrictedArea — heat/cooldowns in `CONFIG.wanted.events`) onto the heat
  system; `missionAdjust(±stars)` lets mission scripts move the level
  through the same thresholds.
- **Budgets per level** (0→5): police ground 0/1/2/3/4/6 (mirrors the
  existing pursuit counts), police helicopters from L3 (max 1/1/2),
  military ground from L3 under sustained-pursuit conditions (max 1/2/3),
  military helicopters from L4 (max 1). Ground-police kinds are
  weighted picks (cruiser → +SUV at L2 → +specialist interceptor at L3+);
  every spawn also needs a free budget slot, a passed probability roll,
  an elapsed per-kind cooldown, and the global 2 s simultaneous-spawn
  gap. Existing active units are always counted first.
- **Lifecycles**: REQUESTED → SPAWNING → ACTIVE ↔ PURSUING →
  DISENGAGING → RETURNING → RECYCLED, registered as protected in the
  shared population so civilian cleanup can never recycle a pursuit
  vehicle. Police driving/pursuit stays in `PoliceManager` (gated);
  military trucks drive A* routes via `MilitarySpawnManager`;
  helicopters orbit-follow the player at altitude via pinned waypoints
  and fly to a map-edge exit when the wanted level clears — nothing is
  deleted instantly; budgets release as units leave.
- Debug: `stats().phase6.response` (level, budget vs counts by kind/group,
  lifecycles, cooldown timers).

## Living-city integration (Phase 5)

- **Unified dashboard**: `buildDashboard()` (traffic/PopulationDashboard.js)
  merges population registry + spawn director + simulation + response
  director into one snapshot — totals by category, spawning/waiting/
  recycling counts, district, density factor, wanted level, response
  budget, traffic condition, tiers, spawn/rejection rates, clock. Exposed
  at `stats().phase6.dashboard` and in the F3 overlay.
- **Movement-aware density**: candidates bias ahead of travel (85% and
  outer-band at >250px/s), surround the player when parked (no runaway
  generation — population holds at target), and district factors blend
  50% player district / 50% area sample so crossings transition gradually.
- **Traffic conditions** (empty/light/normal/heavy/congested) are derived
  from live population + stopped fraction in `TrafficSimulation`, and feed
  back: the director pauses insertion while congested.
- **Time of day**: a lightweight clock (18-min day, starts 08:00) shapes
  district density only — morning residential/commuter boost, evening
  downtown/entertainment surge, night reduction with taxi-biased spawns.
  No lighting changes.
- **Performance**: spatial grid for perception/separation candidates
  (verified identical results to brute force), tile-indexed junction
  occupancy, and simulation tiers — NEAR full AI, MEDIUM reduced
  perception cadence & junction checks, FAR cruise-only at 1/3 update
  rate, INACTIVE recycled by the director. Protected pursuit/mission
  traffic never tiers down to inactive.
- **Debug overlay (F3)**: spawn radii rings + edge ticks, signalized
  reservation rects, live stop lines coloured by state, lane dots,
  vehicle collision bounds by category, pursuit lines to the player,
  perception-range circle, and the full dashboard panel.

All tuning lives in `src/traffic/TrafficSpawnConfig.js`:

| Key | Value | Meaning |
| --- | --- | --- |
| `traffic.followDistance` | 46 px | gap to the leader |
| `air.maxVehicles` | 10 | concurrent aircraft (60% of the Phase 6 value 16) |
| `air.spawnInterval` | 2.0 s | air spawn tick |
| `police.maxByLevel` | 0/1/2/3/4/6 | pursuers per star level |
| `police.detectionRadius` | 360 px | line-of-sight spotting range |
| `police.speedsByLevel` | 0–350 px/s | pursuit speed by level |
| `race.checkpoints` | 27 | time-trial gates |

Per-model physics lives in `src/traffic/vehicleCatalog.js`, e.g. supercar
`mass 0.82`, `maxSpeed 140`, `acceleration 325`, `brake 590`, `turnRate 3.5`;
truck `mass 2.6`, `maxSpeed 70`, `acceleration 110`, `brake 380`, `turnRate 2.0`.

## Pedestrians & NPCs (World Completion Phase 6)

- **Real character sprites**: the supplied player/NPC JPG sheets are sliced
  into transparent 192×256 PNG sprite sheets (4 walk frames × 4 directions)
  by `tools/slice-character-sheets.py` into `ASSETS/sprites/characters/`
  (1 player + 36 NPC appearances), registered in the asset manifest as
  `char_player` / `char_npc_00..35`. Re-run the slicer if source art changes.
- **Identities** (`src/npcs/NpcCatalog.js`): every NPC has an appearance,
  name, role and personality traits (friendliness / caution / boldness).
- **Behaviour states** in `PedestrianManager`: walking, standing, waiting,
  crossing (curb-to-curb, vehicle-checked — the only time a ped is on road
  tiles), talking (ambient speech bubbles near a stopped player car),
  travelling (routine trips), reacting (sidesteps threats, hurries past
  police chases) and returning home at night. NPCs also pause to look at
  fresh wrecks.
- **Daily routines** run on the existing clock (no second time system):
  morning commute, daytime work/leisure by district, evening entertainment,
  `home` at night. Trips use bounded A* over sidewalk tiles (road tiles
  cost 8× so streets are crossed only between sidewalk islands), and
  curb crossings at signalized junctions additionally wait for the walk
  phase of `TrafficLightManager`. Roles for all 36 appearances are
  identified from `total_npc.jpg`; conversation lines go through a
  pluggable provider seam (`setConversationProvider`) with local lines as
  fallback, and NPCs also chat with an on-foot player (Phase 7).
- **Memory**: each NPC remembers home/work anchors, being threatened,
  conversations had, and wrecks noticed.
- **Population** is shaped by district + hour (`pedDensityFactor`), same
  rhythm as traffic: entertainment peaks in the evening, nights empty out.

## Debug API

When the game is running, `window.CITYLIFE` exposes:

```js
CITYLIFE.stats()          // fps, frame time, world/renderer stats, player,
                          // wanted, economy, mission, police, traffic + air
CITYLIFE.teleport(tx, ty, angleRadians) // move car, snap camera, clear effects
CITYLIFE.game             // Game instance
CITYLIFE.world            // generated world + indexes
CITYLIFE.player           // PlayerCar facade
CITYLIFE.camera           // Camera
CITYLIFE.assets           // AssetLoader
CITYLIFE.config           // live CONFIG object
```

Telemetry groups: `stats().phase5` (started, paused, muted, race, best lap),
`stats().phase6` (traffic count, air count, active ground/air model ids) and
`stats().phase4` (wanted, cash, mission, police records).

Example:

```js
CITYLIFE.teleport(104, 74);            // jump to a downtown road
CITYLIFE.config.traffic.maxVehicles = 80; // live tuning
CITYLIFE.stats().phase6.vehicleTypes;  // models currently on the road
```

## Verification

All checks are headless Node harnesses plus in-browser tests.

**10-minute ground + air simulation** (600 s at 60 Hz, camera driving a real
route across districts):

- 99.99 % of sampled vehicle centres on road tiles; 0.00 % inside solid tiles.
- 0.29 % of samples stopped (speed < 0.5 px/s) — traffic keeps flowing.
- Average 27.6 ground vehicles (peak 42) and 7.4 aircraft (peak 12).
- 988 ground / 756 air spawns and 951 / 749 culls — healthy recycling.
- 37 of 40 ground models and all 16 aircraft appeared.
- Zero NaN, zero out-of-bounds, zero altitude-band violations.

**Regression suites** (all passing):

| Suite | Coverage |
| --- | --- |
| `phase4-test` | wanted heat/decay, police dispatch → pursuit → catch-up, on-road %, missions, economy, notifications |
| `phase5-test` | race checkpoints, countdown, finish, best lap persistence, audio pitch/nitro, mute save |
| `phase6-traffic-test` | catalog completeness, 56 sprites present, pickers, 10-minute traffic metrics |
| `spawn-director-test` | population config, validator rejections, stationary/fast/district-change scenarios, caps, pooling reuse, protected pursuit/mission vehicles surviving cleanup |
| `traffic-simulation-test` | signal cycle conflicts/timings, red stop + green proceed, yellow stop/go latch, 4-car queue discharge, driver profiles, recovery without teleporting, 90 s downtown integration with zero violations |
| `wanted-response-test` | per-level eligibility/weights/budgets, crime façade + mission adjust, L0–L5 escalation (heli/military gating), pursuit close-in, helicopter follow, disengagement→returning→recycled with zero leaks, spawn spacing |
| `living-city-test` | spatial-grid equivalence, time-of-day factors, district scenarios A–D, heavy-signal queue E/F, 0→5 escalation G/H, fast-travel I (no pop-in, ahead bias), stationary stability J, recycling reuse K, protected pursuit L, dashboard fields, update-cost measurement |
| `traffic-sim-test` | eight spawn points × 60 s: on-road 100 %, no overlaps, wrong-lane and footprint checks |
| `startup-test` | world connectivity, left-hand traffic lane accuracy |
| `nitro-test` / `cheat-test` | boost cap/drain/regeneration, wanted cheats |

**In-browser**: 99 sprites loaded, 0 missing, no console errors on load, start,
drive, chase or race; ~60 FPS with 30+ cars and 10 aircraft on screen; idle
player stays parked with no wanted heat; police reach the player on a 3-star
chase; aircraft visible most of the time with shadows and rotor blur.

## Known limitations

- Arcade physics: single rigid body, no suspension or tyre temperature.
  Vehicles do take collision damage (smoke at >35, disabled at 100);
  the player car smokes but is never disabled.
- Traffic signals cover main-road intersections (39); local junctions are
  yield-controlled by reservation checks — signalizing all 65 measured
  worse (avg population 15→11, stopped 41%), so it was reverted.
- Distant (FAR-tier, >1600px) vehicles obey signals but skip queues/
  perception; compliance tracking resets when they re-enter MEDIUM range.
- Long vehicles still sweep footprint corners over corner pavements in
  tight turns (centres always on-road; never into buildings). Map-edge
  ring corners have chamfered asphalt to absorb most of it.
- Time of day shapes population and a visual day/night grade only —
  no dynamic lighting/shadows overhaul, no headlights.
- Pedestrians use sprite characters with identities/routines (Phase 6);
  crossings happen only at curb tiles and pause for traffic. NPCs do not
  yet converse with an on-foot player (Phase 7) and lines are local data,
  not an AI service.
- Parked cars and small props are decorative; water, buildings and large props
  block the car.
- Skid marks are suppressed off-road; no dust variant yet.
- Aircraft are ambient/response actors and non-collidable.

## Credits

- 128 Seamless Pixel Textures © 2026 OneHex / RetroSFX Lab — see
  `ASSETS/textures/LICENSE.txt`.
- Trees: Blackland tree pack — see `ASSETS/sprites/trees-blackland/COPYING`.
- Ground vehicle and aircraft sprite sheets: supplied for CITY LIFE Phase 6.
- Player car, palms, props and generated vehicles: procedural art for CITY LIFE
  (`tools/generate-sprites.mjs`).
