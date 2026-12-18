/**
 * npcProximity — "the NPC notices the player first" trigger test
 * (Phase A1). Pure functions over pedestrian objects: given the player
 * position/proximity state and the active main-NPC pedestrians, find the
 * closest main NPC inside the interaction radius.
 *
 * Rules (from the design):
 *  - on foot: within ~3 tiles
 *  - in a vehicle: within ~3 tiles AND slowed down (speed under the cap)
 * Riding passengers never trigger.
 */

export const TRIGGER_RADIUS_TILES_ON_FOOT = 3;
export const TRIGGER_RADIUS_TILES_VEHICLE = 3;
/** px/s. The player car tops out around 410-595 px/s; "slowed/stopped" is well under this. */
export const TRIGGER_VEHICLE_MAX_SPEED = 160;

/**
 * @param {number} px player x (px)
 * @param {number} py player y (px)
 * @param {Array} peds active pedestrians (only isMainNpc ones count)
 * @param {object} [opts] { onFoot, speed, tileSize, radiusTiles }
 * @returns {{ped, profile, distPx, distTiles} | null}
 */
export function nearestMainNpc(px, py, peds, opts = {}) {
  if (!Number.isFinite(px) || !Number.isFinite(py) || !Array.isArray(peds)) return null;
  const tileSize = opts.tileSize || 32;
  const onFoot = !!opts.onFoot;
  const radiusTiles = opts.radiusTiles
    ?? (onFoot ? TRIGGER_RADIUS_TILES_ON_FOOT : TRIGGER_RADIUS_TILES_VEHICLE);
  const speed = Math.abs(opts.speed || 0);
  if (!onFoot && speed > TRIGGER_VEHICLE_MAX_SPEED) return null; // driving past too fast
  const maxDist = radiusTiles * tileSize;
  let best = null;
  for (const ped of peds) {
    if (!ped || !ped.isMainNpc || ped.state === 'riding') continue;
    if (!Number.isFinite(ped.x) || !Number.isFinite(ped.y)) continue;
    const distPx = Math.hypot(ped.x - px, ped.y - py);
    if (distPx > maxDist) continue;
    if (!best || distPx < best.distPx) {
      best = { ped, profile: ped.mainProfile || null, distPx, distTiles: distPx / tileSize };
    }
  }
  return best;
}

/** Boolean form of nearestMainNpc (same trigger rules). */
export function isMainNpcInRange(px, py, peds, opts = {}) {
  return nearestMainNpc(px, py, peds, opts) !== null;
}
