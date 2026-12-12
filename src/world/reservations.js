/**
 * Master World Expansion — Part 2 asset-availability policy + reservations.
 *
 * RULE: never invent a building/structure whose asset does not exist.
 * If the asset is missing, the intended location is RESERVED and left as
 * intentional natural ground (empty land is not an error). This module is
 * the central record of those reservations; spatial assignment of plots
 * belongs to the map-reconstruction part that follows. Nothing here is
 * placed into the generated world yet.
 *
 * Ground treatments reference ONLY existing TileType names, so a reserved
 * plot always renders with verified terrain.
 */

export const ASSET_POLICY = Object.freeze({
  neverInventBuildings: true,      // Rule 1: no fabricated structures
  naturalAssetsOnly: true,         // Rule 2: grass/trees/rocks/water/roads/pavement as verified
  emptyLandIntentional: true,      // Rule 3: reserved plots stay coherently empty
  auditBeforePlacement: true,      // Rule 4: see docs/ASSET-REGISTRY.md
  preserveOriginalAssets: true,    // never overwrite/discard source files
});

/** Existing TileType names a reserved plot may be left as. */
export const GROUND_TREATMENTS = Object.freeze(['GRASS', 'DIRT', 'PLAZA', 'PARKING', 'SAND', 'FIELD', 'WOOD']);

/**
 * Structures whose building styles DO exist procedurally (buildingStyles.js)
 * and may be placed by later parts without any reservation:
 * house/apartment/shop/warehouse/factory/tower/glass/office/venue —
 * where venue includes the cinema/arena/pier-hall palettes and signage.
 */
export const AVAILABLE_STRUCTURE_STYLES = Object.freeze([
  'house', 'apartment', 'shop', 'warehouse', 'factory', 'tower', 'glass', 'office', 'venue',
]);

/**
 * Reserved empty plots: intended use recorded, structure NOT built.
 * `plot` stays null until the spatial-design part assigns coordinates.
 */
export const RESERVED_PLOTS = Object.freeze([
  {
    id: 'RES-01',
    intendedUse: 'Airport terminal',
    missingAsset: 'Airport terminal building + runway strip tiles (no airport asset exists in ASSETS/)',
    groundTreatment: 'GRASS',
    plot: null,
    status: 'reserved-empty',
  },
  {
    id: 'RES-02',
    intendedUse: 'University campus',
    missingAsset: 'University building complex asset (none exists; no edu-style buildings in buildingStyles.js)',
    groundTreatment: 'GRASS',
    plot: null,
    status: 'reserved-empty',
  },
  {
    id: 'RES-03',
    intendedUse: 'Hotel tower',
    missingAsset: 'Hotel building style/asset (the HOTEL neon in lighting/day-night.png is reference art only)',
    groundTreatment: 'GRASS',
    plot: null,
    status: 'reserved-empty',
  },
  {
    id: 'RES-04',
    intendedUse: 'Shopping mall',
    missingAsset: 'Mall-scale structure asset (small shop buildings exist; a mall footprint/asset does not)',
    groundTreatment: 'GRASS',
    plot: null,
    status: 'reserved-empty',
  },
  {
    id: 'RES-05',
    intendedUse: 'Bus terminal building',
    missingAsset: 'Bus terminal building asset (bus stops, shelter sprite and road markings exist; a terminal building does not)',
    groundTreatment: 'PARKING',
    plot: null,
    status: 'reserved-empty',
  },
  {
    id: 'RES-06',
    intendedUse: 'Railway station building',
    missingAsset: 'Station building asset (open platforms, plaza tiles, signs and benches exist; no station building sprite/style)',
    groundTreatment: 'PLAZA',
    plot: null,
    status: 'reserved-empty',
  },
  {
    id: 'RES-07',
    intendedUse: 'Subway station interior (underground scene)',
    missingAsset: 'Subway interior tileset/scene (a platform slice exists in infrastructure/subway.png; no enterable interior set)',
    groundTreatment: 'PLAZA',
    plot: null,
    status: 'reserved-empty',
  },
]);
