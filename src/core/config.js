/**
 * Global tuning values. Gameplay code reads from here so tweaking the feel
 * never requires touching renderer or world generation.
 */
export const CONFIG = {
  seed: 0xc17f2026,
  tileSize: 32,

  world: {
    width: 320, // tiles (was 208 in Phases 1–6; layout scales proportionally)
    height: 224, // tiles (was 148) -> 10240×7168 px city
  },

  player: {
    spawnX: 158.5, // tile coords: centre of the central vertical road
    spawnY: 76,
    spawnAngle: 0, // radians, 0 = facing north
    width: 25,
    length: 46,
    wheelTrack: 18, // px between rear wheels (effects)
    rearAxleOffset: 14, // px behind car centre (effects)
  },

  /**
   * Arcade vehicle model. Everything gameplay-facing is tunable here, so the
   * feel can be adjusted without editing the physics module. Units are px and
   * seconds unless noted.
   */
  physics: {
    maxStep: 1 / 120, // fixed substep ceiling (frame-rate independence)

    engine: {
      acceleration: 440, // light, eager throttle
      maxSpeed: 410,
      // Player top speed cap: 100 km/h on the speedometer (HUD converts
      // px/s -> km/h with SPEED_FACTOR 0.31, so 100 / 0.31 ~= 322.6 px/s).
      hardMaxSpeed: 323,
      reverseAcceleration: 270,
      reverseMaxSpeed: 150,
      torqueFalloff: 0.38, // 0 = flat torque, 1 = heavy high-speed falloff
      boostAcceleration: 560, // extra px/s² while nitro is active (Shift)
      boostMaxSpeed: 185, // extra px/s on the soft speed cap while nitro is active
    },

    brakes: {
      deceleration: 860,
    },

    friction: {
      rollingResistance: 18, // constant px/s² loss while coasting
      aerodynamicDrag: 0.062, // px/s² per px/s of speed
    },

    surface: {
      offRoadDrag: 1.6, // drag multiplier on grass/sand/dirt
      offRoadGrip: 0.86, // lateral grip multiplier off-road
      offRoadMaxSpeed: 0.76, // fraction of top speed off-road
    },

    steering: {
      maxSteerLow: 0.75, // rad at crawl speed
      maxSteerHigh: 0.24, // rad at high speed
      fullLockSpeed: 240, // speed at which the high-speed limit applies
      response: 16, // how quickly the wheel turns in
      returnRate: 18, // how quickly it centres when released
      wheelbase: 48, // effective px wheelbase
      yawScaleLow: 1.35, // yaw multiplier at low speed
      yawScaleHigh: 0.6, // yaw multiplier at top speed
      yawResponse: 30, // smooths rotation changes without input lag
    },

    grip: {
      lateral: 12.5, // lateral velocity decay per second (higher = grippier)
    },

    handbrake: {
      lateralGrip: 0.78, // rear grip while sliding (lower = more slide)
      drag: 52, // longitudinal drag; low so momentum is preserved
      engineFactor: 0.45, // throttle authority while handbraking
      yawBoost: 1.32, // extra rotation to help initiate a drift
    },

    drift: {
      slipStart: 24, // lateral px/s before drift is reported
      slipFull: 120, // lateral px/s for full drift intensity
      handbrakeBase: 0.5, // reported intensity for a straight-line handbrake
      minSpeed: 52, // below this, drifting/skid effects are suppressed
      smoothing: 7, // intensity smoothing rate
    },

    collision: {
      restitution: 0.28, // firm but short rebound off walls
      skin: 0.35, // px of separation left at the contact point
    },
  },

  /**
   * Living-city traffic tuning. Arcade AI civilian vehicles; completely
   * separate from the player vehicle physics.
   */
  traffic: {
    enabled: true,
    maxVehicles: 31, // 60% of the Phase 6 cap (52) — calmer streets
    spawnInterval: 1.2, // seconds between spawn ticks (slower refill)
    spawnBurst: 2, // extra spawns per tick while well below the density cap
    vehicleAcceleration: 260, // px/s² cruise acceleration (fallback only)
    stopDeceleration: 170, // px/s² traffic brake (fallback only)
    turnRate: 2.8, // rad/s max turn rate (fallback only)
    turnLookahead: 90, // px before a new heading is chosen
    signals: {
      greenTime: 22, // seconds per direction (spec initial cycle)
      yellowTime: 3,
      allRedTime: 1,
      mainRoadsOnly: true, // main-road junctions signalized; locals yield-controlled (measured better flow)
    },
    timeOfDay: {
      dayLengthSeconds: 1080, // one full in-game day = 18 real minutes
      startHour: 8, // morning start
    },
    followDistance: 46, // px gap to keep from a leader
    followLookahead: 170, // px ahead to consider a leader
    minVehicleGap: 26, // px minimum separation between vehicles
    collisionRadius: 13, // fallback traffic vehicle radius (px)
    playerCollisionRadius: 13, // player body radius (px)
    roadSpeeds: [42, 58, 74, 92, 110], // fallback cruise speeds
    density: {
      default: 0.62,
      downtown: 1.0,
      residential: 0.72,
      industrial: 0.82,
      entertainment: 0.95,
      park: 0.32,
      beach: 0.42,
    },
    spawnSearchRadius: 70, // tiles around the camera searched for a road
  },

  /**
   * Ambient air traffic (Phase 6). Helicopters, props, airliners and jets
   * cruise on their own flight model above the city. Purely atmospheric —
   * they never collide with cars or the player.
   */
  air: {
    enabled: true,
    maxVehicles: 10, // 60% of the Phase 6 value (16) — calmer skies
    spawnInterval: 2.0, // seconds between spawn ticks
    cullPadding: 1.9, // keep-range multiplier vs half viewport
  },

  /**
   * Wanted level (Phase 4). Heat points accumulate from gameplay events;
   * level = highest threshold reached. Heat decays only after a grace
   * period with no new events AND no police detection.
   */
  wanted: {
    maxLevel: 5,
    heatThresholds: [0, 1, 3, 6, 10, 16], // cumulative heat for levels 0..5
    decayDelay: 18, // seconds without events/detection before heat starts decaying
    decayInterval: 6, // seconds per -1 heat while decaying
    streakWindow: 8, // repeat events within this window escalate heat gain
    events: {
      collideTraffic: { heat: 1, cooldown: 1.5 }, // seconds between counted hits
      recklessDriving: { heat: 0.6, cooldown: 3 }, // sustained extreme speed/drifting near traffic
      propertyDamage: { heat: 1.2, cooldown: 2 }, // hitting props/buildings hard
      vehicleTheft: { heat: 2, cooldown: 5 }, // future theft system hook
      restrictedArea: { heat: 1, cooldown: 4 }, // future restricted-zone hook
      // future events plug in here, e.g. hitAndRunPedestrian: { heat: 2, cooldown: 1 }
    },
  },

  /**
   * Police AI (Phase 4). Cars reuse TrafficVehicle movement/collision and
   * navigate the road tile graph with A* (see gameplay/roadGraph.js).
   */
  police: {
    enabled: true,
    maxByLevel: [0, 1, 2, 3, 4, 6], // active pursuers per wanted level 0..5
    spawnInterval: 2.5, // seconds between spawns
    spawnMinDist: 420, // px from player (never on top of the player)
    spawnMaxDist: 780, // px from player
    detectionRadius: 360, // px: can spot the player (with line of sight)
    acquireTime: 0.4, // seconds of sight needed: Detection -> Pursuit
    loseSightTime: 6, // seconds unseen in Pursuit -> Search
    searchTime: 24, // seconds searching last-known area before giving up to Patrol
    replanInterval: 0.6, // seconds between A* replans in Pursuit
    speedsByLevel: [0, 200, 240, 280, 315, 350], // pursuit target speeds px/s
    patrolSpeed: 85,
    searchSpeed: 110,
    cullDist: 1100, // px: disengaged cars this far from the player are removed
  },

  /** Delivery missions (Phase 4). */
  missions: {
    enabled: true,
    offerDelay: 4, // seconds before the first mission is offered
    rewardDelay: 7, // seconds between missions after success/failure
    pickupMinDist: 500, // px from player to pickup (approx, snapped to road)
    pickupMaxDist: 1700, // widened for the larger 320×224 city
    dropoffMinDist: 1100, // px from pickup to dropoff (approx, snapped to road)
    dropoffMaxDist: 3600,
    expectedSpeed: 130, // px/s assumed for time-limit calculation
    timeFactor: 1.7, // time limit = distance/expectedSpeed * factor + bonus
    timeBonus: 18, // extra seconds
    baseReward: 120,
    rewardPerPx: 0.12,
    arriveRadius: 46, // px: close enough to pick up / deliver
  },

  /** Player cash (Phase 4). */
  economy: {
    startingCash: 250,
  },

  /**
   * Mission framework (Phase 9). The dynamic generator is fully local;
   * an optional external provider hook may be injected by hosts — core
   * gameplay must NEVER depend on it (failures fall back to templates).
   */
  missionsFramework: {
    enabled: true,
    firstOfferDelaySec: 3,
    eventEveryMinSec: 60,
    eventEveryMaxSec: 120,
    apiProvider: null,
  },

  /** Time-trial racing (Phase 5). Circuit is generated on the road graph. */
  race: {
    enabled: true,
    countdownTime: 3.2, // seconds of 3-2-1-GO before the lap timer starts
    checkpointRadius: 58, // px from a checkpoint centre that counts as passing it
    checkpointSpacingPx: 650, // target spacing between checkpoint gates along the route
    waypointCount: 6, // generated loop waypoints around the start
    waypointRadiusTiles: [74, 116], // loop radius range (tiles); widened for the larger city
    finishHoldTime: 6, // seconds the finish panel stays before returning to idle
  },

  /** Engine/process audio (Phase 5, Web Audio — no external files). */
  audio: {
    masterVolume: 0.9,
    engineGain: 0.16, // throttle-on engine level
    idleGain: 0.05, // coasting/idle hum
    skidGain: 0.22,
    nitroGain: 0.12,
  },

  camera: {
    smoothing: 7.2,
    lookAhead: 0.22,
    lookAheadSmoothing: 3.2,
  },

  /**
   * Nitro boost (Shift). The meter lives on PlayerCar; VehiclePhysics only
   * sees a 0..1 boost factor. Drains while held (+accelerate), refills
   * over time after a short delay, faster while drifting.
   */
  nitro: {
    capacity: 100,
    drainPerSec: 34,
    regenPerSec: 8,
    regenDelay: 1.2, // seconds after last use before regen starts
    driftRegenBonus: 20, // extra regen per second while drifting
    minActivate: 15, // meter needed to start a boost (once active it can drain to 0)
    rampRate: 5, // boost factor ramp speed per second (smooth engagement)
  },

  render: {
    maxDpr: 2,
    tileMargin: 2,
  },
};

export const COLORS = {
  asphalt: '#3b3e45',
  asphaltDark: '#33363c',
  asphaltLight: '#474b53',
  lane: '#e6d9a7',
  curb: '#d7d4c5',
  ui: '#f0b34c',
};
