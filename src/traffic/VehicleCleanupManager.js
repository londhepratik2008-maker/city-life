import { VEHICLE_CATEGORIES, LIFECYCLE } from './TrafficSpawnConfig.js';

/**
 * VehicleCleanupManager — lifecycle end-game for civilian traffic.
 *
 * A civilian is recycled (returned to the pool) only when ALL hold:
 *   - it is beyond the cleanup radius (3 screen widths by default),
 *   - it is not visible on screen,
 *   - it is not protected (mission-critical / pursuit traffic is exempt),
 *   - its category is civilian (police/aircraft manage their own ends).
 * Civilians beyond the active radius (2 screen widths) but inside cleanup
 * are marked DISTANT; they return to ACTIVE when back in range.
 */
export class VehicleCleanupManager {
  constructor(population, spawnManager, points, cfg) {
    this.population = population;
    this.spawnManager = spawnManager;
    this.points = points;
    this.cfg = cfg;
    this.stats = { recycled: 0, skippedProtected: 0 };
  }

  /**
   * @param ctx { camera, radii {cleanupR, activeR}, onRecycle(vehicle) }
   * @returns { recycled, distant, skippedProtected }
   */
  cleanup(ctx = {}) {
    const { camera, radii, onRecycle } = ctx;
    let recycled = 0;
    let distant = 0;
    let skippedProtected = 0;
    if (!radii) return { recycled, distant, skippedProtected };

    for (const rec of [...this.population.records(VEHICLE_CATEGORIES.CIVILIAN)]) {
      const v = rec.vehicle;
      const dist = Math.hypot(v.x - radii.centreX, v.y - radii.centreY);

      if (rec.protected) {
        if (dist > radii.cleanupR) skippedProtected++;
        continue;
      }

      if (dist > radii.cleanupR && !this.points.isVisible(v.x, v.y, camera, 0)) {
        this.population.setState(v, LIFECYCLE.RECYCLED);
        this.population.unregister(v);
        this.spawnManager.release(v);
        this.stats.recycled++;
        recycled++;
        if (onRecycle) onRecycle(v);
        continue;
      }

      const next = dist > radii.activeR ? LIFECYCLE.DISTANT : LIFECYCLE.ACTIVE;
      if (rec.state !== next) this.population.setState(v, next);
      if (next === LIFECYCLE.DISTANT) distant++;
    }
    this.stats.skippedProtected += skippedProtected;
    return { recycled, distant, skippedProtected };
  }
}
