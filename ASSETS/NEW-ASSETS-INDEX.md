# New assets — organized by intended use in CITY LIFE

Received as loose PNGs/JPGs in a staging folder; organized 2026-12-12 and
then moved out of staging into the main `ASSETS/` tree (same category
folders, now at `ASSETS/` top level — the `NEW ASSETS` folder no longer
exists). Nothing here is wired into the game yet — filed by the system
that would eventually use each piece. The master sheet is kept intact in
`sprite-sheets/` and the per-topic files are crops sliced out of it
(panel seams detected from the sheet; originals unchanged).

## Layout

| Folder | Files | Intended use in game |
| --- | --- | --- |
| `sprite-sheets/` | `assetfile.png` (1916×821 master) | Source sheet for all crops below — keep as reference |
| `buildings/` | `buildings-infrastructure-reference.jpg` (1344×756 board) + 25 category crops | Future enterable building interiors for all 623 buildings (houses, apartments, shops, restaurants, venues, warehouses, offices, towers, glass, factories, police, hospitals, garages, dealerships, gas, parking, stations, subway, misc, arena, aquarium, bowl, cinema, pier hall, showboat). Counts on the sheet match the generated city (shops 104, towers 51, gas 6, …) — use as the interior design reference. Safehouses deliberately excluded from that sheet. |
| `collectibles/` | `collectables_1.png` (star coin icon), `collectable_2.png` (coin spin frames), `collectibles-panel.png` (logo + sparkles crop) | Cash-stash collectibles (Phase 12): spin animation HUD/world pickup, sparkle pickup FX |
| `vehicles/` | `taxi.png`, `bus.png` | New vehicle types: taxi spawns, bus traffic/transport |
| `infrastructure/` | `bus-stop.png`, `railway.png`, `trains.png`, `stations.png`, `subway.png` | Bus-stop props/signage, rail corridor + trains, station/subway set dressing |
| `lighting/` | `day-night.png` | Lit street lamps, lit windows, HOTEL/BAR neon — night ambience pass |
| `ui/` | `radio.png` | Radio station logos (VIBE FM, ROCK FM, CLASSIC FM, NEWS RADIO, HITZ FM) + Now Playing widget |
| `interiors/` | `home-interiors.png` | Future safehouse/home interiors (bedroom, living room, kitchen, bathroom) |

## Notes before any of this can be used in-game
- **Coins** (`collectables_1/2`) have solid white/black card backgrounds —
  need transparency keying (or re-export) before use as sprites.
- **Sheet crops still contain their dark panel backgrounds** and section
  labels; vehicles are posed at multiple angles, so using them needs
  slicing into individual sprites + flood-fill transparency in the style
  of `tools/generate-sprites.mjs` / the character-sheet slicer.
- **Trains/railway/stations/subway** imply a rail network the current city
  doesn't have — future feature, stored ready.
- **Home interiors** imply enterable safehouse interiors (currently
  panel-based) — future feature, stored ready.
- **Buildings board** is a JPG design reference (miniature layout studies,
  ~120px per interior) — not usable as sprites directly; interiors would
  need redrawing/slicing at game tile scale when that feature is built.
  The category crops in `buildings/` are reference clippings from it.
