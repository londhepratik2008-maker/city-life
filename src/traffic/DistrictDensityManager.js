import { Zone } from '../world/tileTypes.js';
import { TRAFFIC_SPAWN_CONFIG } from './TrafficSpawnConfig.js';

/**
 * DistrictDensityManager — traffic density multipliers per district/road.
 *
 * Base table lives in TrafficSpawnConfig.districtDensity:
 *   Downtown 1.0 · Entertainment 0.85 · Residential 0.55 · Industrial 0.40
 *   Outer roads (park/beach/default) 0.25
 *
 * The live factor additionally scales with wanted level, and exposes hooks
 * for time-of-day and special-event systems when those exist (both are
 * neutral 1.0 today — there is no day/night cycle yet).
 */
const ZONE_FACTOR_KEYS = {
  [Zone.DOWNTOWN]: 'downtown',
  [Zone.RESIDENTIAL]: 'residential',
  [Zone.INDUSTRIAL]: 'industrial',
  [Zone.ENTERTAINMENT]: 'entertainment',
  [Zone.PARK]: 'park',
  [Zone.BEACH]: 'beach',
};

export class DistrictDensityManager {
  constructor(world, cfg = TRAFFIC_SPAWN_CONFIG) {
    this.world = world;
    this.cfg = cfg;
    this._eventMultiplier = 1;
    this._lastFactor = cfg.districtDensity.default ?? 0.25;
    this._lastKey = 'default';
    this.timeManager = null; // optional TimeOfDayManager (set by TrafficManager)
  }

  /** Density multiplier for the district containing tile (tx,ty). */
  factorAtTile(tx, ty) {
    const zoneId = this.world.zoneAt ? this.world.zoneAt(tx, ty) : Zone.NONE;
    const key = ZONE_FACTOR_KEYS[zoneId] || this.keyForZone(zoneId);
    this._lastKey = key;
    const base = this.cfg.districtDensity[key] ?? this.cfg.districtDensity.default ?? 0.25;
    return base * this.timeOfDayScale(key);
  }

  keyForZone(zoneId) {
    return ZONE_FACTOR_KEYS[zoneId] || 'default';
  }

  factorAtPixel(px, py) {
    const ts = this.world.tileSize;
    return this.factorAtTile(Math.floor(px / ts), Math.floor(py / ts));
  }

  /** Special-event hook (missions/races can raise/lower density). */
  setEventMultiplier(x) {
    this._eventMultiplier = Math.max(0, Number.isFinite(x) ? x : 1);
  }

  /**
   * Time-of-day density scale for a district key. Uses the injected
   * TimeOfDayManager clock when present (Phase 5); neutral otherwise.
   */
  timeOfDayScale(districtKey) {
    if (!this.timeManager) return 1;
    return this.timeManager.factorFor(districtKey || this._lastKey || 'default');
  }

  wantedScale(wantedLevel = 0) {
    const table = this.cfg.wantedDensityScale || [1];
    const lv = Math.max(0, Math.min(table.length - 1, Math.floor(wantedLevel || 0)));
    return table[lv] ?? 1;
  }

  /**
   * Live density factor around the player: half the player's own district,
   * half the average over the nearby road network (so crossing a district
   * border changes density gradually, not in a cliff edge).
   */
  currentFactor(player, camera, wantedLevel = 0) {
    const ts = this.world.tileSize;
    const anchor = player || camera;
    let factor;
    if (anchor && Number.isFinite(anchor.x)) {
      const own = this.factorAtPixel(anchor.x, anchor.y);
      const ownKey = this.keyForZone(
        this.world.zoneAt ? this.world.zoneAt(Math.floor(anchor.x / ts), Math.floor(anchor.y / ts)) : Zone.NONE,
      );
      const cx = Math.floor(anchor.x / ts);
      const cy = Math.floor(anchor.y / ts);
      let sum = 0;
      let n = 0;
      for (let y = Math.max(0, cy - 40); y <= Math.min(this.world.height - 1, cy + 40); y += 8) {
        for (let x = Math.max(0, cx - 60); x <= Math.min(this.world.width - 1, cx + 60); x += 8) {
          sum += this.factorAtTile(x, y);
          n++;
        }
      }
      const areaAvg = n ? sum / n : own;
      factor = own * 0.5 + areaAvg * 0.5;
      this._lastKey = ownKey; // debug label = the player's district, not the last sample
    } else {
      factor = this.cfg.districtDensity.default ?? 0.25;
    }
    factor *= this.wantedScale(wantedLevel) * this.timeOfDayScale() * this._eventMultiplier;
    this._lastFactor = Math.max(0.05, Math.min(1.25, factor));
    return this._lastFactor;
  }

  /** Last computed factor + which district key it came from (debug). */
  debug() {
    return { factor: this._lastFactor, districtKey: this._lastKey, eventMultiplier: this._eventMultiplier };
  }
}
