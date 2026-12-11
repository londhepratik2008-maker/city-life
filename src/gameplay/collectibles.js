import { TileType } from '../world/tileTypes.js';

/**
 * Collectibles (Phase 12) — hidden cash stashes stashed around the city
 * at landmarks (plazas, parking lots, stations, shoreline, garages,
 * dealerships). Positions are deterministic from the world seed, so a
 * given city always hides the same stashes. Collected ids persist in
 * the safehouse save via serialize()/load().
 */

export const COLLECTIBLE_COUNT = 24;
export const COLLECTIBLE_RADIUS = 44;

function mulberry(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class CollectibleManager {
  constructor(world) {
    this.world = world;
    this.points = this._generate(world);
    this.collected = new Set();
  }

  _generate(world) {
    const ts = world.tileSize;
    const rng = mulberry((world.seed || 0xc17f2026) ^ 0xc011ec7);
    const anchors = [];
    for (const a of world.plazaAreas || []) anchors.push({ x: (a.x + a.w / 2) * ts, y: (a.y + a.h / 2) * ts });
    for (const s of world.policeStations || []) anchors.push({ x: s.x, y: s.y });
    for (const lot of world.parkingLots || []) anchors.push({ x: (lot.x + lot.w / 2) * ts, y: (lot.y + lot.h / 2) * ts });
    for (const loc of world.locations || []) anchors.push({ x: loc.entrance.x, y: loc.entrance.y });
    if (world.shoreline) {
      for (const frac of [0.2, 0.5, 0.8]) {
        const tx = Math.floor(world.width * frac);
        const ty = world.shoreline[tx];
        if (ty) anchors.push({ x: (tx + 0.5) * ts, y: (ty - 1.5) * ts });
      }
    }
    // Shuffle deterministically, then jitter each anchor onto nearby
    // non-solid ground (road/sidewalk/plaza), keeping stashes spread out.
    for (let i = anchors.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [anchors[i], anchors[j]] = [anchors[j], anchors[i]];
    }
    const pts = [];
    for (const a of anchors) {
      if (pts.length >= COLLECTIBLE_COUNT) break;
      let spot = null;
      for (let tries = 0; tries < 24 && !spot; tries++) {
        const ang = rng() * Math.PI * 2;
        const dist = rng() * 120;
        const x = a.x + Math.cos(ang) * dist;
        const y = a.y + Math.sin(ang) * dist;
        if (world.isSolidAtPixel(x, y)) continue;
        const t = world.tileAt(Math.floor(x / ts), Math.floor(y / ts));
        if (t === TileType.WATER || t === TileType.BUILDING) continue;
        if (pts.some((p) => Math.hypot(p.x - x, p.y - y) < 260)) continue;
        spot = { x, y };
      }
      if (spot) pts.push({ id: pts.length, x: spot.x, y: spot.y, reward: 50 + Math.floor(rng() * 21) * 5 });
    }
    return pts;
  }

  get remaining() { return this.points.length - this.collected.size; }
  isCollected(id) { return this.collected.has(id); }
  uncollectedNear(x, y, radius) {
    return this.points.filter((p) => !this.collected.has(p.id) && Math.hypot(p.x - x, p.y - y) < radius);
  }

  /** Collect the nearest uncollected stash within radius. Returns it or null. */
  tryCollect(x, y, radius = COLLECTIBLE_RADIUS) {
    let best = null;
    let bd = radius;
    for (const p of this.points) {
      if (this.collected.has(p.id)) continue;
      const d = Math.hypot(p.x - x, p.y - y);
      if (d < bd) { bd = d; best = p; }
    }
    if (best) this.collected.add(best.id);
    return best;
  }

  serialize() { return { collected: [...this.collected] }; }

  load(data) {
    if (data && Array.isArray(data.collected)) {
      this.collected = new Set(data.collected.filter((id) => this.points.some((p) => p.id === id)));
    }
  }
}
