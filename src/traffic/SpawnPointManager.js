import { TileType } from '../world/tileTypes.js';
import { TRAFFIC_SPAWN_CONFIG } from './TrafficSpawnConfig.js';

/**
 * SpawnPointManager — proposes candidate spawn points around the player.
 *
 * Radii are computed from the camera viewport at its current zoom:
 *   spawn radius   = spawnRadiusScreens   (1.5) × viewport width
 *   active radius  = activeRadiusScreens  (2.0) × viewport width
 *   cleanup radius = cleanupRadiusScreens (3.0) × viewport width
 * (all in world pixels, measured from the camera centre).
 *
 * Candidates are biased toward the direction the player is travelling
 * (65% in a cone ahead, scaled by player speed — a parked player gets
 * uniform placement) and snapped to the nearest road tile within a few
 * tiles. The SpawnValidator makes the final safety decision.
 */
export class SpawnPointManager {
  constructor(world, cfg = TRAFFIC_SPAWN_CONFIG) {
    this.world = world;
    this.cfg = cfg;
  }

  /** Radii (world px) + viewport size for the current camera. */
  radiiFor(camera, fallbackCentre) {
    const zoom = camera?.zoom || 1;
    const viewW = camera ? camera.width / zoom : 1280;
    const viewH = camera ? camera.height / zoom : 720;
    const cx = camera ? camera.x : (fallbackCentre?.x ?? this.world.spawn?.x ?? 0);
    const cy = camera ? camera.y : (fallbackCentre?.y ?? this.world.spawn?.y ?? 0);
    return {
      viewW,
      viewH,
      centreX: cx,
      centreY: cy,
      spawnR: this.cfg.spawnRadiusScreens * viewW,
      activeR: this.cfg.activeRadiusScreens * viewW,
      cleanupR: this.cfg.cleanupRadiusScreens * viewW,
    };
  }

  viewRect(camera, margin = 0) {
    if (!camera) return null;
    const zoom = camera.zoom || 1;
    const halfW = camera.width / 2 / zoom;
    const halfH = camera.height / 2 / zoom;
    return {
      left: camera.x - halfW - margin,
      right: camera.x + halfW + margin,
      top: camera.y - halfH - margin,
      bottom: camera.y + halfH + margin,
    };
  }

  isVisible(px, py, camera, margin = 0) {
    const r = this.viewRect(camera, margin);
    if (!r) return false;
    return px > r.left && px < r.right && py > r.top && py < r.bottom;
  }

  /** Player travel direction (unit vec) or null when effectively parked. */
  playerDirection(player) {
    if (!player || !Number.isFinite(player.x)) return null;
    const speed = player.speed ?? 0;
    if (Math.abs(speed) < 25) return null; // parked/crawling: no bias
    const a = player.angle ?? 0;
    const sign = speed < 0 ? -1 : 1; // reversing: travel is backwards
    return { x: Math.sin(a) * sign, y: -Math.cos(a) * sign };
  }

  _snapRoadTile(tx, ty, maxRadius = 6) {
    const w = this.world;
    const isRoad = (x, y) =>
      x >= 0 && y >= 0 && x < w.width && y < w.height && w.tileAt(x, y) === TileType.ROAD;
    if (isRoad(tx, ty)) return { x: tx, y: ty };
    let best = null;
    let bestD = Infinity;
    for (let r = 1; r <= maxRadius; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (!isRoad(tx + dx, ty + dy)) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) { bestD = d; best = { x: tx + dx, y: ty + dy }; }
        }
      }
      if (best) return best;
    }
    return { x: tx, y: ty }; // validator will reject as no-road
  }

  /**
   * Next raw candidate: { tx, ty, dirX, dirY } in a road tile near the
   * spawn annulus, biased ahead of the player when moving.
   * ctx: { player, camera, radii }
   */
  nextCandidate(ctx = {}) {
    const { player, camera, radii } = ctx;
    const w = this.world;
    const ts = w.tileSize;
    const R = radii || this.radiiFor(camera, player);
    const dir = this.playerDirection(player);
    const baseAngle = dir ? Math.atan2(dir.y, dir.x) : 0;
    const minDist = Math.hypot(R.viewW, R.viewH) / 2 + 24; // just past the corners
    const maxDist = Math.max(minDist + 32, Math.min(R.spawnR, R.activeR * 0.95));

    const playerSpeed = Math.abs(player?.speed || 0);
    const fast = playerSpeed > 250;
    for (let tries = 0; tries < 8; tries++) {
      let ang;
      // Movement-aware distribution (Phase 5 §2): a fast player gets most
      // candidates ahead in the outer band (prepare upcoming roads early),
      // a slow/stationary player gets the surrounding ring.
      const aheadProb = fast ? 0.85 : this.cfg.aheadBias;
      if (dir && Math.random() < aheadProb) {
        ang = baseAngle + (Math.random() * 2 - 1) * this.cfg.aheadConeRad;
      } else {
        ang = Math.random() * Math.PI * 2;
      }
      const outerBias = fast && dir ? 0.35 + Math.random() * 0.65 : Math.random();
      const dist = Math.sqrt(minDist * minDist + outerBias * (maxDist * maxDist - minDist * minDist));
      const px = R.centreX + Math.cos(ang) * dist;
      const py = R.centreY + Math.sin(ang) * dist;
      if (px < ts * 2 || py < ts * 2 || px > w.width * ts - ts * 2 || py > w.height * ts - ts * 2) {
        continue;
      }
      const tile = this._snapRoadTile(Math.floor(px / ts), Math.floor(py / ts));
      return {
        tx: tile.x,
        ty: tile.y,
        dirX: Math.cos(ang),
        dirY: Math.sin(ang),
      };
    }
    return null;
  }
}
