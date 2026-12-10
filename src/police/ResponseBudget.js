/**
 * ResponseBudget — per-wanted-level response budgets, eligibility
 * thresholds, spawn weights, chances and cooldowns (Phase 4 spec §3–5).
 *
 * Eligibility thresholds are NOT guaranteed spawns: actual spawning also
 * needs a free budget slot, a passed probability roll, and an elapsed
 * per-kind cooldown. Police ground numbers mirror the existing
 * CONFIG.police.maxByLevel so pursuit strength is unchanged.
 */
export const RESPONSE_KINDS = {
  policeCruiser:    { group: 'policeGround',    category: 'police',   minLevel: 1, typeId: 'police_cruiser',    role: 'ground' },
  policeSuv:        { group: 'policeGround',    category: 'police',   minLevel: 2, typeId: 'police_suv',        role: 'ground' },
  policeSpecialist: { group: 'policeGround',    category: 'police',   minLevel: 3, typeId: 'police_interceptor', role: 'ground' },
  policeHeli:       { group: 'policeHeli',      category: 'police',   minLevel: 3, airTypeId: 'heli_military', role: 'air' },
  militaryGround:   { group: 'militaryGround',  category: 'military', minLevel: 3, typeId: 'truck_olive',     role: 'ground' },
  militaryHeli:     { group: 'militaryHeli',    category: 'military', minLevel: 4, airTypeId: 'heli_olive',    role: 'air' },
};

export const RESPONSE_CONFIG = {
  // Max simultaneous vehicles per group, by wanted level 0..5.
  budgetByLevel: [
    { policeGround: 0, policeHeli: 0, militaryGround: 0, militaryHeli: 0 },
    { policeGround: 1, policeHeli: 0, militaryGround: 0, militaryHeli: 0 },
    { policeGround: 2, policeHeli: 0, militaryGround: 0, militaryHeli: 0 },
    { policeGround: 3, policeHeli: 1, militaryGround: 1, militaryHeli: 0 },
    { policeGround: 4, policeHeli: 1, militaryGround: 2, militaryHeli: 1 },
    { policeGround: 6, policeHeli: 2, militaryGround: 3, militaryHeli: 1 },
  ],
  // Weighted ground-police kind choice per level (0 = never eligible).
  weights: {
    1: { policeCruiser: 100 },
    2: { policeCruiser: 60, policeSuv: 40 },
    3: { policeCruiser: 40, policeSuv: 30, policeSpecialist: 30 },
    4: { policeCruiser: 30, policeSuv: 30, policeSpecialist: 40 },
    5: { policeCruiser: 25, policeSuv: 25, policeSpecialist: 50 },
  },
  // Per-attempt spawn probability for director-managed kinds, by level.
  spawnChance: {
    policeHeli: { 3: 0.5, 4: 0.7, 5: 0.9 },
    militaryGround: { 3: 0.35, 4: 0.6, 5: 0.8 },
    militaryHeli: { 4: 0.4, 5: 0.7 },
  },
  // Seconds between spawn attempts after a successful spawn (per kind).
  cooldowns: { policeHeli: 12, militaryGround: 15, militaryHeli: 25 },
  recheckSeconds: 2, // re-try cadence when ineligible / chance failed
  // Military ground vehicles at level 3 additionally require a sustained
  // high-heat pursuit (special-response conditions, spec §3/§4).
  specialConditions: {
    militaryGround: { minSecondsAtLevel: 15, minHeatFraction: 0.5 },
  },
  // Aircraft follow behaviour.
  aircraft: {
    orbitRadiusPoliceHeli: 230,
    orbitRadiusMilitaryHeli: 300,
    spawnMinDistPx: 600,
    spawnMaxDistPx: 950,
    exitDistPx: 1500, // returning aircraft recycle beyond this from player
  },
  // Military ground spawn placement (px from player, snapped to road).
  militaryGround: { spawnMinDistPx: 520, spawnMaxDistPx: 880, minPlayerDistPx: 420 },
};

export class ResponseBudget {
  constructor(cfg = RESPONSE_CONFIG) {
    this.cfg = cfg;
  }

  budgetFor(level) {
    const lv = Math.max(0, Math.min(5, Math.floor(level || 0)));
    return this.cfg.budgetByLevel[lv] || this.cfg.budgetByLevel[0];
  }

  eligibleKinds(level) {
    return Object.entries(RESPONSE_KINDS)
      .filter(([, def]) => level >= def.minLevel)
      .map(([kind]) => kind);
  }

  weightsFor(level) {
    return this.cfg.weights[Math.max(0, Math.min(5, Math.floor(level || 0)))] || {};
  }

  spawnChance(kind, level) {
    const table = this.cfg.spawnChance[kind];
    if (!table) return 1;
    return table[Math.max(0, Math.min(5, Math.floor(level || 0)))] ?? 0;
  }

  /**
   * Can a vehicle of `kind` be requested now?
   * counts: registry group counts. snapshot: wanted snapshot (level,
   * timeAtLevel, heatFraction). Returns {ok, reason}.
   */
  canSpawn(kind, level, counts, snapshot = {}) {
    const def = RESPONSE_KINDS[kind];
    if (!def) return { ok: false, reason: 'unknown-kind' };
    if (level < def.minLevel) return { ok: false, reason: 'below-eligibility-level' };
    const budget = this.budgetFor(level);
    if ((counts?.[def.group] ?? 0) >= (budget[def.group] ?? 0)) {
      return { ok: false, reason: 'budget-full' };
    }
    const special = this.cfg.specialConditions[kind];
    if (special && level <= 3) {
      if ((snapshot.timeAtLevel ?? 0) < special.minSecondsAtLevel) return { ok: false, reason: 'special-conditions' };
      if ((snapshot.heatFraction ?? 0) < special.minHeatFraction) return { ok: false, reason: 'special-conditions' };
    }
    return { ok: true, reason: 'ok' };
  }
}
