/**
 * Central asset manifest.
 *
 * Everything the game draws is addressed by a semantic key here, so the art
 * can be replaced without touching gameplay or rendering code:
 *   • swap a PNG in ASSETS/textures/32px or ASSETS/sprites, or
 *   • point a key at a new file below.
 *
 * See ASSETS/textures/README.txt for the bundled tile pack license.
 */

const texture = (category, index) =>
  `ASSETS/textures/32px/${category}/${category}_${String(index).padStart(2, '0')}.png`;

const textureSet = (category, count = 16) =>
  Array.from({ length: count }, (_, i) => texture(category, i + 1));

const treeSet = () => {
  const paths = [];
  const tiers = [
    ['', ''],
    ['_m', 's3'],
    ['_s', 's2'],
    ['_t', 's1'],
  ];
  for (const [folderSuffix, namePrefix] of tiers) {
    for (let n = 1; n <= 8; n++) {
      paths.push(
        `ASSETS/sprites/trees-blackland/tree${n}${folderSuffix}/${namePrefix}tree${n}_00.png`,
      );
    }
  }
  return paths;
};

/* ---------------------------------------------------- Phase 6 vehicle pack */
// Ground cars (40; suv_black removed with its deleted asset) and aircraft (16)
// sliced from the supplied sprite sheets.
const GROUND_SPRITES = [
  'sport_red', 'classic_green', 'truck_olive', 'sport_blue',
  'sport_yellow', 'muscle_orange', 'police_cruiser', 'sedan_silver',
  'pickup_teal', 'super_lime', 'van_maroon', 'taxi_yellow',
  'buggy_black', 'van_white', 'buggy_orange', 'roadster_silver',
  'sport_orange', 'sport_lime', 'classic_red', 'offroad_tan',
  'super_white', 'convertible_teal', 'sport_pink', 'sport_purple',
  'classic_blue', 'sport_green', 'police_interceptor', 'sport_lime2',
  'pickup_rust', 'sedan_dark', 'classic_cream', 'police_suv',
  'classic_purple', 'sedan_solar', 'super_yellow', 'pickup_green',
  'sport_copper', 'sedan_black', 'buggy_green',
  'bus_blue', // Classic Expansion: route bus sliced from ASSETS/vehicles/bus.png
];

const AIR_SPRITES = [
  'heli_military', 'heli_rescue', 'heli_tan', 'heli_navy',
  'heli_orange', 'heli_blue', 'heli_olive', 'heli_gray',
  'plane_fighter_ww2', 'airliner_white', 'plane_twin_orange', 'airliner_white2',
  'jet_gray', 'biplane_yellow', 'plane_twin_teal', 'biplane_yellow2',
];

const vehicleMap = (names, prefix) =>
  Object.fromEntries(
    names.map((name) => [`${prefix}${name}`, `ASSETS/sprites/vehicles/${name}.png`]),
  );

/* ------------------------------------------- Phase 6 character sheets */
// Sliced by tools/slice-character-sheets.py from the supplied player/NPC
// JPG sheets: 192x256 PNGs, 4 walk frames x 4 directions (down, left,
// right, up), 48x64 cells. Player (1) + NPC appearances (36).
//
// The five main (API-chat) NPCs have their own named sheets, renamed in
// ASSETS/sprites/characters/ and reserved for them ONLY (ambient peds
// never spawn with these appearances — see PedestrianManager):
//   Maya=npc_04 sheet, Arjun=npc_01, Sofia=npc_10, Tomas=npc_05, Diego=npc_22
const MAIN_CHARACTER_SHEETS = {
  char_npc_01: 'ASSETS/sprites/characters/Arjun.png',
  char_npc_04: 'ASSETS/sprites/characters/Maya.png',
  char_npc_05: 'ASSETS/sprites/characters/Tomas.png',
  char_npc_10: 'ASSETS/sprites/characters/Sofia.png',
  char_npc_22: 'ASSETS/sprites/characters/Diego.png',
};
const CHARACTER_MAP = {
  char_player: 'ASSETS/sprites/characters/player.png',
  ...Object.fromEntries(
    Array.from({ length: 36 }, (_, i) => {
      const id = `char_npc_${String(i).padStart(2, '0')}`;
      return [id, MAIN_CHARACTER_SHEETS[id] ?? `ASSETS/sprites/characters/npc_${String(i).padStart(2, '0')}.png`];
    }),
  ),
};

export const ASSET_MANIFEST = {
  textures: {
    stone: textureSet('stone'),
    brick: textureSet('brick'),
    wood: textureSet('wood'),
    grass: textureSet('grass'),
    dirt: textureSet('dirt'),
    sand: textureSet('sand'),
    water: textureSet('water'),
    metal: textureSet('metal'),
  },

  sprites: {
    playerCar: 'ASSETS/sprites/player_car.png',
    coinSheet: 'ASSETS/sprites/collectibles/coin_sheet.png', // Classic Expansion: 8-frame spin (56px cells)
    trainCars: 'ASSETS/sprites/trains/train_cars.png', // Classic Expansion: 4 cars, 180px cells
    busShelter: 'ASSETS/sprites/props/bus_shelter.png', // Classic Expansion sliced shelter prop
    explosionAtlas: 'ASSETS/fx/explosions.png', // Phase 16 blast frames (expl_01..07, 11)
    palms: ['ASSETS/sprites/palm_a.png', 'ASSETS/sprites/palm_b.png'],
    // Legacy generic cars/truck/boat sprites were loaded every startup but
    // never drawn (superseded by the Phase 6 vehicle pack) — removed from
    // the manifest in Phase 6.1; files remain in ASSETS/sprites/.
    beach: 'ASSETS/beach/spr_Beach.png',
    tree: treeSet(),
    ...vehicleMap(GROUND_SPRITES, 'veh_'),
    ...vehicleMap(AIR_SPRITES, 'air_'),
    ...CHARACTER_MAP,
  },
};

/** Human-readable credits shown in the console and README. */
export const ASSET_CREDITS = [
  '128 Seamless Pixel Textures © 2026 OneHex / RetroSFX Lab (see ASSETS/textures/LICENSE.txt)',
  'Trees: Blackland tree pack (see ASSETS/sprites/trees-blackland/COPYING)',
  'Vehicles, palms, props: generated for CITY LIFE Phase 1',
  'Phase 6 vehicle pack: 40 ground vehicles + 16 aircraft (supplied sprite sheets); Classic Expansion route bus sliced from supplied bus panel',
  'Beach shoreline strip: ASSETS/beach/spr_Beach.png (supplied beach art)',
];
