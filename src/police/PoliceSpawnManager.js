import { GROUND_TYPES } from '../traffic/vehicleCatalog.js';
import { RESPONSE_KINDS } from './ResponseBudget.js';

/**
 * PoliceSpawnManager — decides WHICH ground police vehicle may join a
 * pursuit (weights by wanted level) for the ResponseDirector's gate.
 * Driving/pursuit itself stays in PoliceManager; this manager only picks
 * the kind (cruiser/SUV/specialist interceptor) within budget.
 */
export const GROUND_POLICE_KINDS = ['policeCruiser', 'policeSuv', 'policeSpecialist'];

export class PoliceSpawnManager {
  constructor(registry, budget) {
    this.registry = registry;
    this.budget = budget;
  }

  /** Weighted kind pick for a wanted level (null below level 1). */
  chooseKind(level, rng = Math.random) {
    const weights = this.budget.weightsFor(level);
    let total = 0;
    for (const kind of GROUND_POLICE_KINDS) total += weights[kind] || 0;
    if (total <= 0) return null;
    let roll = rng() * total;
    for (const kind of GROUND_POLICE_KINDS) {
      roll -= weights[kind] || 0;
      if (roll <= 0) return kind;
    }
    return GROUND_POLICE_KINDS[0];
  }

  typeForKind(kind) {
    const def = RESPONSE_KINDS[kind];
    return def ? GROUND_TYPES[def.typeId] || null : null;
  }

  /**
   * Gate consulted by PoliceManager before each spawn.
   * Returns {type, kind} to allow a specific vehicle, or null to deny.
   */
  gate(info) {
    const level = info.level || 0;
    if (level < 1) return null;
    const counts = this.registry.countsByGroup();
    const budget = this.budget.budgetFor(level);
    if (counts.policeGround >= budget.policeGround) return null;
    // Also respect PoliceManager's own desired headcount (maxByLevel):
    if (info.desired !== undefined && info.activeTotal !== undefined && info.activeTotal >= info.desired + 2) {
      return null;
    }
    const kind = this.chooseKind(level);
    if (!kind) return null;
    const type = this.typeForKind(kind);
    return type ? { type, kind } : null;
  }
}
