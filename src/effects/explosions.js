/**
 * explosions (Phase 16) — pure damage-threshold logic shared by Game
 * (fire/explode checks) and tests. Vehicle damage already existed
 * (smoke >35, disabled at 100); this adds the missing top end:
 * flames from 65, detonation at 100 with splash falloff.
 */

export const FIRE_DAMAGE_THRESHOLD = 65;
export const EXPLODE_DAMAGE = 100;
export const BLAST_RADIUS = 115;

/** Splash damage at a distance from a detonation centre. */
export function blastDamageAt(dist) {
  if (!Number.isFinite(dist) || dist >= BLAST_RADIUS) return 0;
  const t = 1 - dist / BLAST_RADIUS;
  return Math.round(8 + t * t * 52);
}

/** A vehicle detonates when its damage reaches 100 and it hasn't yet. */
export function shouldExplode(vehicle) {
  return !!vehicle && (vehicle.damage || 0) >= EXPLODE_DAMAGE && !vehicle._exploded;
}

/** A vehicle is on fire (flames, not just smoke) at/above the threshold. */
export function isBurning(vehicle) {
  return !!vehicle && (vehicle.damage || 0) >= FIRE_DAMAGE_THRESHOLD;
}
