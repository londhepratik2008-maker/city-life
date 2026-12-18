# CITY LIFE — Asset Registry (Master World Expansion, Part 2)

Absolute policy (from Part 2): **never invent a structure whose asset is
missing.** Missing structures get a reserved empty plot (central record:
`src/world/reservations.js`) left as intentional natural ground. Every asset
below was inspected on disk (format/dimensions/alpha measured, panels viewed).
Originals are never overwritten; processed derivatives live beside them and
are listed separately. Tile grid is 32px; all placements are tile-based.

Asset ID scheme: `TEX` textures · `BLD` procedural buildings · `PRP` props ·
`VEH` vehicles · `CHR` characters · `NAT` nature · `TRN` rail/transit ·
`REF` reference panels (not placeable as-is) · `FX` effects · `AUD` audio ·
`SRC` archival sources.

## Reserved plots (missing assets — do not build)

| ID | Intended use | Missing asset | Ground now | Status |
|---|---|---|---|---|
| RES-01 | Airport terminal | Terminal building + runway tiles | GRASS | reserved-empty |
| RES-02 | University campus | University complex asset | GRASS | reserved-empty |
| RES-03 | Hotel tower | Hotel building style (HOTEL neon = reference art) | GRASS | reserved-empty |
| RES-04 | Shopping mall | Mall-scale structure (small shops exist) | GRASS | reserved-empty |
| RES-05 | Bus terminal building | Terminal building (stops/shelters exist) | PARKING | reserved-empty |
| RES-06 | Railway station building | Station building (open platforms exist) | PLAZA | reserved-empty |
| RES-07 | Subway interior scene | Interior tileset (entrances exist) | PLAZA | reserved-empty |

Structures that **do** exist and need no reservation: house, apartment, shop,
warehouse (75 live), factory, tower, glass, office, venue — incl. **cinema**
(venue palette + CINEMA signage in live city).

## TEX — textures & tile art

| Asset ID | Filename / pattern | Dir | Format | Dims | Transparency | Layout | Usage | Placement |
|---|---|---|---|---|---|---|---|---|
| TEX-32 | `{brick,dirt,grass,metal,sand,stone,water,wood}_{01..16}.png` (128 files) | `ASSETS/textures/32px/<cat>/` | PNG RGB | 32×32 each | Opaque (seamless) | 8 categories × 16 | **In use** (manifest) ground/roofs | 1 tile each |
| TEX-32DUP | same 128 names | `ASSETS/32px/` | PNG RGB | 32×32 | Opaque | identical | Unused duplicate (MD5-verified = TEX-32) | — |
| TEX-64 | same 128 names | `ASSETS/64px/` | PNG RGB | 64×64 | Opaque | 8×16 | Unused (HiDPI source) | — |
| TEX-ATL32 | `atlas_32px_16x8.png` | `ASSETS/atlas/` (+ identical copy in `ASSETS/tilesets/`) | PNG RGBA | 512×256 | Alpha present | 16×8 atlas | Unused by manifest | — |
| TEX-ATL64 | `atlas_64px_16x8.png` | `ASSETS/atlas/` | PNG RGBA | 1024×512 | Alpha present | 16×8 atlas | Unused | — |
| TEX-PREV | 256 files (128²×128 + 256²×128) | `ASSETS/preview_4x/` | PNG RGB | 128/256 | Opaque | previews | Archival only | — |

## BLD — buildings (procedural; no building PNGs exist)

Drawn by `buildingRenderer.js` from 25 palettes in `buildingStyles.js` + TEX-32
roof textures (metal/brick/stone subsets). Live default city: **623 buildings**
(footprints 3–12 × 3–10 tiles; 16,258 footprint tiles total).

| Style ID | Styles (palettes) | Live count | Roofs | District |
|---|---|---|---|---|
| BLD-house | house (terracotta, navy-slate, moss, warm-brick) | 205 | gable/hip | Residential |
| BLD-shop | shop (coral, teal, mustard, plum) | 104 | flat | Entertainment |
| BLD-warehouse | warehouse (corrugated, rust, pale) | 75 | flat | Industrial |
| BLD-apartment | apartment (rosewood, seafoam) | 68 | flat | Residential |
| BLD-tower | tower (concrete, brick, glass) | 51 | flat | Downtown |
| BLD-venue | venue (cinema, arena, pier-hall) | 43 | flat | Entertainment |
| BLD-office | office (sandstone, slate) | 31 | flat | Downtown |
| BLD-factory | factory (sawtooth, ochre) | 27 | sawtooth/flat | Industrial |
| BLD-glass | glass (aqua-glass, blue-glass) | 19 | flat | Downtown |

Signage is procedural canvas text (254 signed buildings live). **No hotel,
mall, university, airport, station-building or terminal styles exist** → RES-01…06.

## PRP — props (procedural canvas, 1 tile each unless noted)

Makers in `propSprites.js`: `lamp` (308 live), `trafficLight`, `bench` (55),
`hydrant` (14), `parasol` (60), `fountain` (2), `container` (18), `crate` (5),
`barrel` (5), `marketStall` (10), `planter` (49), `billboard` (5), `sign` (7),
`busStop` (4; sliced shelter derivative below), `lifeguard` (4), `towel` (41),
`lily` (3), `rock` (9), `swings/slide/sandbox` (1 ea). Fallbacks for
tree/palm/car/truck/boat exist but are unused while loaded sprites exist.

| Asset ID | File | Format/Dims | Transparency | Usage |
|---|---|---|---|---|
| PRP-SHELTER | `ASSETS/sprites/props/bus_shelter.png` | PNG RGBA 96×54 | Real alpha (keyed from REF panel) | Drawn inside procedural busStop prop |

## VEH — vehicles (single top-down sprites, rotated by renderer; no frame animation)

57 files in `ASSETS/sprites/vehicles/`, all PNG RGBA 25×54…98×94, real alpha
(0–255), manifest-loaded as `veh_<name>`:
`airliner_white, airliner_white2, biplane_yellow, biplane_yellow2, buggy_black,
buggy_green, buggy_orange, bus_blue, classic_blue, classic_cream, classic_green,
classic_purple, classic_red, convertible_teal, heli_blue, heli_gray,
heli_military, heli_navy, heli_olive, heli_orange, heli_rescue, heli_tan,
jet_gray, muscle_orange, offroad_tan, pickup_green, pickup_rust, pickup_teal,
plane_fighter_ww2, plane_twin_orange, plane_twin_teal, police_cruiser,
police_interceptor, police_suv, roadster_silver, sedan_black, sedan_dark,
sedan_silver, sedan_solar, sport_blue, sport_copper, sport_green, sport_lime,
sport_lime2, sport_orange, sport_pink, sport_purple, sport_red, sport_yellow,
super_lime, super_white, super_yellow, suv_black, taxi_yellow, truck_olive,
van_maroon, van_white` (41 ground incl. `taxi_yellow` 28×54 and the sliced
`bus_blue` 40×84, + 16 air = 57 files).
Footprint dims come from `vehicleCatalog.js` (car 11×21 … bus 16×36 half-extents).
Legacy `ASSETS/sprites/{car_blue,car_gray,car_teal,car_white,car_yellow,truck,boat}.png`
exist but are **not** in the manifest/never drawn. `player_car.png` (32×52 RGBA) is in use.

## CHR — characters

| Asset ID | Files | Format/Dims | Transparency | Layout | Usage |
|---|---|---|---|---|---|
| CHR-PLAYER | `sprites/characters/player.png` | PNG RGBA 192×256 | Real alpha | 4 dirs × 4 frames, 48×64 cells | `char_player` on-foot |
| CHR-NPC | `sprites/characters/npc_00…35.png` (36) | PNG RGBA 192×256 | Real alpha | same | `char_npc_xx` pedestrians (no seated pose) |
| CHR-SRC | `npcs&their animations/column_1…9_animation.jpg` (1152×864) + `total_npc.jpg` (1344×756) | JPEG RGB | None | source sheets | Already sliced into above |
| CHR-CONCEPT | `player/main_player.jpg` 1152×864 | JPEG RGB | None | concept art | Unused |

## NAT — nature & terrain art

| Asset ID | Files | Format/Dims | Transparency | Usage |
|---|---|---|---|---|
| NAT-TREE | `sprites/trees-blackland/` 128 PNGs (32 trees × 4 size tiers: 72×65, 55×50, 35×32, 15×14) | PNG RGBA | Real alpha | 32 manifest-loaded (`treeSet()`), 1,014 props live |
| NAT-PALM | `sprites/palm_a.png`, `palm_b.png` (64×96) | PNG RGBA | Real alpha | In use (43 live) |
| NAT-BEACH | `beach/spr_Beach.png` 480×896 | PNG RGBA | Opaque (255) | In use, shoreline strip |
| NAT-BUSH | `trees_and_bushes_pack/trees-and-bushes.png` + duplicate `sprites/trees_and_bushes.png` (288×160) | PNG RGB | None (opaque sheet) | Unused sheet (+ .psd source) |

## TRN — rail/transit derivatives (processed, in use)

| Asset ID | File | Format/Dims | Transparency | Layout/Usage |
|---|---|---|---|---|
| TRN-CARS | `sprites/trains/train_cars.png` | PNG RGBA 720×44 | Real alpha | 4 cells ×180px; drawn by `renderer._drawTrains` |
| TRN-BUS | `sprites/vehicles/bus_blue.png` (see VEH) | PNG RGBA 40×84 | Real alpha | `veh_bus_blue` |
| TRN-COIN | `sprites/collectibles/coin_sheet.png` | PNG RGBA 448×56 | Real alpha | 8 cells ×56px spin; collectible renderer |
| TRN-RAIL | *(procedural)* `tileFactory.createRailTrack/createRailCrossing` | canvas 32×32 | n/a | RAIL tiles + road variant-7 crossings |
| TRN-LOGOS | `ui/logos/{vibe_fm,rock_fm,classic_fm,news_radio,hitz_fm,now_playing}.png` | PNG RGB ~138×94 | Opaque plaques | Stored; not yet rendered in HUD |

## REF — reference panels (NOT placeable directly: RGB, no alpha, panel bg + labels)

`ASSETS/vehicles/{taxi,bus}.png` (444×270 / 467×270, 8 poses ea.) ·
`ASSETS/infrastructure/{bus-stop,trains,railway,stations,subway}.png`
(471×270, 540×250, 393×250, 507×244, 526×244) ·
`ASSETS/lighting/day-night.png` (444×250, lamps/neon/lit windows) ·
`ASSETS/ui/radio.png` (473×250) ·
`ASSETS/collectibles/{collectables_1,collectable_2,collectibles-panel}.png`
(RGBA but alpha 255–255 opaque cards; 588×517, 722×521, 470×270) ·
`ASSETS/sprite-sheets/assetfile.png` (1916×821 master) ·
`ASSETS/interiors/home-interiors.png` (835×244) ·
`ASSETS/buildings/buildings-infrastructure-reference.jpg` (1344×756) + 25 crops
(124×84…514×132, miniature interior studies).
Processing required before any use: slice → background-key → scale (done for
TRN-* above; the rest remain reference). Rail art is horizontal-straight only:
**vertical/curve/junction rail tiles are missing** (asset gap, not reserved plots).

## FX / AUD / SRC

- FX-EXPL: `fx/explosions.png` (1024×1024 RGBA, real alpha) + generated
  `explosionAtlas.js` — in use. Other `fx/*` sheets (fire, blood, bubbles,
  teleporter) present but unused at runtime.
- AUD: **no audio files exist anywhere in the repo.** All audio is procedural
  WebAudio (`engineAudio`, `ambientAudio`, `radioManager` sequencer).
- SRC: `ASSETS/images/` 384 PNG source frames (explosion/hit/muzzle/rocket),
  `ASSETS/source-images/` 5 JPEGs, `ASSETS/32px/` duplicate pack — archival.
  `ASSETS/__MACOSX/`, `desktop.ini` files — junk, ignore.

## AI-NPC / hackathon additions (Phase A0-A6, procedural — no new files)

All original to CITY LIFE, drawn/spoken at runtime; nothing to license:

- **Emote bubbles:** canvas glyphs in `src/rendering/renderer.js`
  (`_drawEmoteBubble`) for the fixed emote list — neutral, happy,
  excited, amused, grateful, annoyed, angry, scared, suspicious, sad,
  thinking, speech. Glyph+dot design keeps them crisp at any zoom.
- **Main-NPC head icon:** pulsing `!` ping (`_drawMainNpcMarker`),
  minimap gold squares (`hud.js`), panel avatar is a text-initial disc
  (CSS) — portrait upgrades can swap in square crops later.
- **Panel UI:** DOM/CSS frosted glass (`#npc-panel` in `styles/main.css`,
  `src/ui/npcPanel.js`); MIC/listening states are CSS classes.
- **Sounds:** procedural WebAudio blips (`src/ai/npcSounds.js` — pop,
  send, receive, mic start/stop). Still zero audio files in the repo.
- **Voice:** browser SpeechRecognition/SpeechSynthesis only; no assets.

## Missing assets required (priority for future parts)

1. **Blockers for new structures:** airport terminal + runway (RES-01),
   university complex (RES-02), hotel style (RES-03), mall structure (RES-04),
   bus terminal building (RES-05), station building (RES-06), subway interior
   set (RES-07) — each reserved above; build **only if/when** real assets arrive.
2. **Rail completeness:** vertical + curve + junction rail tiles.
3. **Polish (optional):** seated passenger pose, neon sign sprites
   (day-night panel needs re-keying), radio logo HUD rendering.
