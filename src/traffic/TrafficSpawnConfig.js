/**
 * TrafficSpawnConfig — central tuning for the dynamic vehicle population
 * system (VehicleSpawnDirector and friends).
 *
 * Radii are expressed in "screen widths": one screen width is the camera
 * viewport width in world pixels at the current zoom
 * (`camera.width / camera.zoom`), so the population bands follow the
 * player at any resolution/zoom. All values here are initial tuning and
 * are meant to be adjusted live (tests and the debug API read them).
 */

export const VEHICLE_CATEGORIES = {
  CIVILIAN: 'civilian',
  POLICE: 'police',
  MILITARY: 'military',
  AIRCRAFT: 'aircraft',
  MISSION_CRITICAL: 'missionCritical',
};

/** Full vehicle lifecycle: REGISTERED -> ELIGIBLE -> SPAWN REQUESTED ->
 *  VALIDATION -> ACTIVE -> DISTANT -> RECYCLED (pooled). */
export const LIFECYCLE = {
  REGISTERED: 'registered',
  ELIGIBLE: 'eligible',
  SPAWN_REQUESTED: 'spawnRequested',
  VALIDATION: 'validation',
  ACTIVE: 'active',
  DISTANT: 'distant',
  RECYCLED: 'recycled',
};

/** Rejection reasons reported by SpawnValidator (debug counters). */
export const REJECT = {
  NO_ROAD: 'no-road',
  NO_HEADING: 'no-valid-heading',
  LANE_AHEAD_BLOCKED: 'lane-blocked-ahead',
  INSIDE_SOLID: 'inside-solid',
  FOOTPRINT_OFF_ROAD: 'footprint-off-road',
  INSIDE_INTERSECTION: 'inside-intersection',
  OCCUPIED: 'occupied',
  TOO_CLOSE_AHEAD: 'too-close-ahead',
  TOO_CLOSE_BEHIND: 'too-close-behind',
  TOO_CLOSE_PLAYER: 'too-close-player',
  TOO_CLOSE_JUNCTION: 'too-close-junction',
  VISIBLE: 'visible',
  OUTSIDE_SPAWN_RADIUS: 'outside-spawn-radius',
  OUT_OF_WORLD: 'out-of-world',
};

export const TRAFFIC_SPAWN_CONFIG = {
  /* ---------------------------------------------------------- radii */
  spawnRadiusScreens: 2.2, // candidates spawn within this distance of the camera centre
  activeRadiusScreens: 2.6, // beyond this a civilian is DISTANT (still simulated)
  cleanupRadiusScreens: 3.0, // beyond this (and off-screen) a civilian is recycled

  /* ------------------------------------------------- population targets */
  visibleMin: 8, // desired on-screen civilian count band
  visibleMax: 14,
  nearbyMin: 18, // desired count inside the active radius band
  nearbyMax: 26,
  softCap: 30, // normal civilian population ceiling (before district factor)
  absoluteCap: 36, // hard ceiling no tuning path may exceed

  /* ------------------------------------------------------ spawn timing */
  spawnIntervalMin: 2, // seconds between attempts at full population...
  spawnIntervalMax: 5, // ...scaled down when far below target (see Director)
  candidateAttempts: 40, // spawn-point candidates tried per spawn request

  /* ---------------------------------------------- direction preference */
  aheadBias: 0.65, // probability a candidate is placed ahead of the player
  aheadConeRad: 1.2, // half-angle of the "ahead" cone (±~69°)

  /* ------------------------------------------------------- spawn safety */
  visibilityMarginPx: 280, // spawn must be this far outside the viewport rect
  occupiedRadiusPx: 52, // no vehicle centre within this of the spawn point
  corridorHalfWidthPx: 26, // lateral band for ahead/behind gap checks
  aheadGapPx: 96, // keep this clear ahead of the spawn point
  behindGapPx: 72, // keep this clear behind the spawn point
  playerMinDistPx: 70, // never materialise on/near the player

  /* ------------------------------------------------ district densities */
  // Multipliers on the soft cap, keyed by district. Park/beach streets use
  // the "outer roads" value via DistrictDensityManager.
  districtDensity: {
    downtown: 1.0,
    entertainment: 0.85,
    residential: 0.55,
    industrial: 0.4,
    outer: 0.25,
    park: 0.35,
    beach: 0.5,
    default: 0.25,
  },

  /* ------------------------------------------- dynamic density scaling */
  // Wanted level -> population multiplier (busier streets during trouble is
  // also just more witnesses; tune freely). Index = wanted level 0..5.
  wantedDensityScale: [1, 1, 1.05, 1.1, 1.15, 1.2],
};
