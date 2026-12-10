import { TRAFFIC_SPAWN_CONFIG } from './TrafficSpawnConfig.js';

/**
 * PopulationDashboard — one unified snapshot of every population system
 * (Phase 5 §1/§8): civilian director, traffic simulation, response
 * director and the shared vehicle registry report here. Pure assembly:
 * Game/debug/tests pass in the parts, this returns the flat dashboard.
 */
export function buildDashboard(parts = {}) {
  const {
    populationCounts = {},
    spawnDebug = {},
    simDebug = {},
    responseDebug = null,
    clock = null,
    districtName = 'Unknown',
    wantedLevel = 0,
    frameMs = 0,
    fps = 0,
  } = parts;

  const byState = populationCounts.byState || {};
  const attempts = spawnDebug.attempts || 0;
  const rejected = spawnDebug.rejected || 0;
  const avgInterval = spawnDebug.avgSpawnIntervalSeconds || 0;

  return {
    // §1 unified population
    totalActive: populationCounts.total ?? 0,
    civilian: populationCounts.civilian ?? 0,
    police: populationCounts.police ?? 0,
    military: populationCounts.military ?? 0,
    aircraft: populationCounts.aircraft ?? 0,
    missionCritical: populationCounts.missionCritical ?? 0,
    spawning: (byState.spawnRequested || 0) + (byState.validation || 0) + (byState.spawning || 0),
    waitingForInsertion: spawnDebug.waitingRetries || 0,
    recycling: spawnDebug.recycled || 0,
    pooled: spawnDebug.pooled || 0,
    district: districtName,
    playerDamage: parts.playerDamage || 0,
    pedestrians: parts.pedestrianCount || 0,
    incidents: parts.incidentCount || 0,
    trafficDensityFactor: spawnDebug.factor || 0,
    districtDensityTable: { ...TRAFFIC_SPAWN_CONFIG.districtDensity },
    wantedLevel,
    responseBudget: responseDebug?.budget || null,
    responseCounts: responseDebug?.counts?.byGroup || null,

    // §8 debug panel fields
    condition: simDebug.condition || 'normal',
    tiers: simDebug.tiers || { near: 0, medium: 0, far: 0 },
    spawnRatePerMin: avgInterval > 0 ? Math.round((60 / avgInterval) * 10) / 10 : 0,
    avgSpawnIntervalSeconds: avgInterval,
    rejectionRate: attempts > 0 ? Math.round((rejected / attempts) * 1000) / 10 : 0,
    attempts,
    rejected,
    waitingAtRed: simDebug.queues?.totalQueued || 0,
    approachingIntersections: simDebug.approachingIntersections || 0,
    stuckVehicles: simDebug.stuckVehicles || 0,
    violations: simDebug.violations || 0,
    clock: clock ? clock.format() : null,
    clockPhase: clock ? clock.phase() : null,
    fps: Math.round(fps),
    frameMs: Math.round((frameMs || 0) * 10) / 10,
  };
}
