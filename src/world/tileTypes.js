/** Terrain identifiers stored in the world grid. */
export const TileType = Object.freeze({
  GRASS: 0,
  SAND: 1,
  WATER: 2,
  ROAD: 3,
  SIDEWALK: 4,
  PLAZA: 5,
  DIRT: 6,
  WOOD: 7,
  PARK_PATH: 8,
  PARKING: 9,
  BUILDING: 10,
  FIELD: 11,
  RAIL: 12, // Classic Expansion surface railway corridor (see world/railway.js)
});

export const SOLID_TILES = new Set([TileType.WATER, TileType.BUILDING]);

export const isBuildableGround = (type) =>
  type === TileType.GRASS ||
  type === TileType.DIRT ||
  type === TileType.PLAZA ||
  type === TileType.SAND;

/** Zone identifiers for the four districts + park + beach. */
export const Zone = Object.freeze({
  NONE: 0,
  DOWNTOWN: 1,
  RESIDENTIAL: 2,
  INDUSTRIAL: 3,
  ENTERTAINMENT: 4,
  PARK: 5,
  BEACH: 6,
});
