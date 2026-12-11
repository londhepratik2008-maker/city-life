import { TileType } from '../world/tileTypes.js';

/**
 * Mission templates (Phase 9) — structured, data-driven mission blueprints.
 *
 * Each template: { id, category, title, baseReward, minTier, vehicleRequired,
 * delegate?, build(ctx, helpers) -> draft|null }. A draft is
 * { objectives:[...], reward, timeLimit, districtKey?, parMs? } where
 * objectives are {kind:'reach',x,y,label,radius?} | {kind:'fuel',minFuel} |
 * {kind:'ownVehicle',baseline} | {kind:'district',district,label} |
 * {kind:'race'} (delegated to RaceManager by MissionSystem).
 *
 * Templates never touch the world directly beyond the helpers supplied by
 * the generator, which keeps them unit-testable with a seeded RNG.
 */

export const MissionCategory = Object.freeze({
  STORY: 'story',
  DELIVERY: 'delivery',
  TAXI: 'taxi',
  RACE: 'race',
  TIMETRIAL: 'timetrial',
  COLLECTION: 'collection',
  EXPLORATION: 'exploration',
  TIMED: 'timed',
  DISTRICT: 'district',
  EVENT: 'event',
});

/** World-position helpers shared by templates + story chapters. */
export function makeHelpers(world, rng) {
  const ts = world.tileSize;
  const roadSpotNear = (x, y, radiusTiles = 28) => {
    const cx = Math.floor(x / ts);
    const cy = Math.floor(y / ts);
    for (let r = 0; r <= radiusTiles; r += 2) {
      for (let i = 0; i < 10; i++) {
        const ang = rng() * Math.PI * 2;
        const tx = Math.round(cx + Math.cos(ang) * r);
        const ty = Math.round(cy + Math.sin(ang) * r);
        if (world.tileAt(tx, ty) === TileType.ROAD) return { x: (tx + 0.5) * ts, y: (ty + 0.5) * ts };
      }
    }
    return null;
  };
  const roadSpotInRing = (x, y, minDist, maxDist, tries = 60) => {
    for (let i = 0; i < tries; i++) {
      const ang = rng() * Math.PI * 2;
      const dist = minDist + rng() * (maxDist - minDist);
      const px = x + Math.cos(ang) * dist;
      const py = y + Math.sin(ang) * dist;
      const spot = roadSpotNear(px, py, 20);
      if (!spot) continue;
      const d = Math.hypot(spot.x - x, spot.y - y);
      if (d >= minDist * 0.65 && d <= maxDist * 1.15) return spot;
    }
    return null;
  };
  const roadSpotInDistrict = (districtKey, x, y, minDist, maxDist, tries = 80) => {
    for (let i = 0; i < tries; i++) {
      const spot = roadSpotInRing(x, y, minDist, maxDist, 6);
      if (!spot) continue;
      const loc = world.locationAtPixel ? world.locationAtPixel(spot.x, spot.y) : null;
      if (loc && loc.key === districtKey) return spot;
    }
    // Fallback anywhere in the district: ring sampling around the player
    // can never reach a far district (e.g. beach from Residential),
    // which soft-locked story chapters 4 and 6. Sample the whole map.
    // Pass 1: road tiles in-district. Pass 2: ANY standable tile — some
    // districts have no road tiles at all under their key (beach roads
    // are 'waterfront'; park roads fall under surrounding districts),
    // so reach points there must be sand/path ground.
    for (let pass = 0; pass < 2; pass++) {
      const tries = pass === 0 ? 240 : 400;
      for (let i = 0; i < tries; i++) {
        const tx = 2 + Math.floor(rng() * (world.width - 4));
        const ty = 2 + Math.floor(rng() * (world.height - 4));
        const sx = (tx + 0.5) * ts;
        const sy = (ty + 0.5) * ts;
        if (pass === 0 && world.tileAt(tx, ty) !== TileType.ROAD) continue;
        if (pass === 1 && world.isSolidAtPixel(sx, sy)) continue;
        const loc = world.locationAtPixel ? world.locationAtPixel(sx, sy) : null;
        if (loc && loc.key === districtKey) return { x: sx, y: sy };
      }
    }
    return null;
  };
  const landmarks = () => {
    const pts = [];
    for (const a of world.plazaAreas || []) pts.push({ x: (a.x + a.w / 2) * ts, y: (a.y + a.h / 2) * ts, label: 'the plaza fountain' });
    for (const s of world.policeStations || []) pts.push({ x: s.x, y: s.y, label: 'the police station' });
    for (const lot of world.parkingLots || []) pts.push({ x: (lot.x + lot.w / 2) * ts, y: (lot.y + lot.h / 2) * ts, label: 'the parking lot' });
    for (const loc of world.locations || []) {
      if (loc.kind === 'dealership' || loc.kind === 'garage') pts.push({ x: loc.entrance.x, y: loc.entrance.y, label: loc.name });
    }
    if (world.shoreline) {
      const tx = Math.floor(world.width / 3);
      const ty = world.shoreline[tx];
      if (ty) pts.push({ x: (tx + 0.5) * ts, y: (ty - 1.5) * ts, label: 'the beach shoreline' });
    }
    return pts.filter((p) => !world.isSolidAtPixel(p.x, p.y));
  };
  const locationsOfKind = (kind) => (world.locations || []).filter((l) => l.kind === kind);
  const nearestLocation = (kind, x, y) => {
    let best = null;
    let bd = Infinity;
    for (const l of locationsOfKind(kind)) {
      const d = Math.hypot(l.entrance.x - x, l.entrance.y - y);
      if (d < bd) { bd = d; best = l; }
    }
    return best;
  };
  return { ts, roadSpotNear, roadSpotInRing, roadSpotInDistrict, landmarks, locationsOfKind, nearestLocation };
}

const reach = (spot, label, radius) => ({ kind: 'reach', x: spot.x, y: spot.y, label, ...(radius ? { radius } : {}) });
const totalDist = (pts) => pts.reduce((s, p, i) => (i ? s + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : s), 0);

export const MISSION_TEMPLATES = [
  {
    id: 'delivery_classic', category: MissionCategory.DELIVERY, title: 'Courier Run',
    baseReward: 0, minTier: 0, vehicleRequired: true, delegate: 'legacyDelivery',
    build: () => ({ objectives: [], reward: 0, timeLimit: null }),
  },
  {
    id: 'taxi_fare', category: MissionCategory.TAXI, title: 'Taxi Fare',
    baseReward: 180, minTier: 0, vehicleRequired: true,
    build: (ctx, h) => {
      const pickup = h.roadSpotInRing(ctx.player.x, ctx.player.y, 350, 1200);
      if (!pickup) return null;
      const dropoff = h.roadSpotInRing(pickup.x, pickup.y, 1100, 2900);
      if (!dropoff) return null;
      const dist = Math.hypot(dropoff.x - pickup.x, dropoff.y - pickup.y);
      return {
        objectives: [reach(pickup, 'Pick up your passenger'), reach(dropoff, 'Drop off your passenger')],
        reward: Math.round((120 + dist * 0.09) / 5) * 5,
        timeLimit: Math.round(dist / 110 * 2.2 + 45),
      };
    },
  },
  {
    id: 'race_sprint', category: MissionCategory.RACE, title: 'Street Race',
    baseReward: 300, minTier: 1, vehicleRequired: true, delegate: 'race',
    build: () => ({ objectives: [{ kind: 'race', label: 'Finish the race' }], reward: 300, timeLimit: null }),
  },
  {
    id: 'timetrial_par', category: MissionCategory.TIMETRIAL, title: 'Time Trial',
    baseReward: 250, minTier: 0, vehicleRequired: true, delegate: 'race',
    build: () => ({ objectives: [{ kind: 'race', label: 'Beat the par time' }], reward: 250, timeLimit: null, par: true }),
  },
  {
    id: 'collection_scrap', category: MissionCategory.COLLECTION, title: 'Scrap Run',
    baseReward: 220, minTier: 0, vehicleRequired: true,
    build: (ctx, h) => {
      const garages = h.locationsOfKind('garage')
        .map((l) => ({ x: l.entrance.x, y: l.entrance.y, label: l.name }))
        .sort((a, b) => Math.hypot(a.x - ctx.player.x, a.y - ctx.player.y) - Math.hypot(b.x - ctx.player.x, b.y - ctx.player.y))
        .slice(0, 3);
      if (garages.length < 3) return null;
      return {
        objectives: garages.map((g) => reach(g, `Collect scrap at ${g.label}`)),
        reward: 220, timeLimit: Math.round(totalDist([{ x: ctx.player.x, y: ctx.player.y }, ...garages]) / 120 * 1.8 + 60),
      };
    },
  },
  {
    id: 'exploration_landmarks', category: MissionCategory.EXPLORATION, title: 'City Explorer',
    baseReward: 200, minTier: 0, vehicleRequired: false,
    build: (ctx, h, rng) => {
      const pts = h.landmarks();
      if (pts.length < 2) return null;
      const chosen = [];
      let from = { x: ctx.player.x, y: ctx.player.y };
      for (let i = 0; i < 3 && pts.length; i++) {
        const far = pts.filter((p) => Math.hypot(p.x - from.x, p.y - from.y) > 450);
        const pool = far.length ? far : pts;
        const pick = pool[Math.floor(rng() * pool.length)];
        chosen.push(pick);
        from = pick;
        pts.splice(pts.indexOf(pick), 1);
      }
      if (!chosen.length) return null;
      return {
        objectives: chosen.map((p) => reach(p, `Visit ${p.label}`)),
        reward: 200, timeLimit: null,
      };
    },
  },
  {
    id: 'timed_rush', category: MissionCategory.TIMED, title: 'Checkpoint Rush',
    baseReward: 260, minTier: 1, vehicleRequired: true,
    build: (ctx, h) => {
      const pts = [];
      let from = { x: ctx.player.x, y: ctx.player.y };
      for (let i = 0; i < 3; i++) {
        const spot = h.roadSpotInRing(from.x, from.y, 550, 1300);
        if (!spot) return null;
        pts.push(spot);
        from = spot;
      }
      const dist = totalDist([{ x: ctx.player.x, y: ctx.player.y }, ...pts]);
      return {
        objectives: pts.map((p, i) => reach(p, `Checkpoint ${i + 1}`)),
        reward: 260, timeLimit: Math.round(dist / 150 * 1.35 + 20),
      };
    },
  },
  {
    id: 'district_tour', category: MissionCategory.DISTRICT, title: 'District Tour',
    baseReward: 240, minTier: 0, vehicleRequired: false,
    build: (ctx, h, rng) => {
      const keys = ['downtown', 'beach', 'industrial', 'entertainment', 'park', 'residential'];
      const key = keys[Math.floor(rng() * keys.length)];
      const spot = h.roadSpotInDistrict(key, ctx.player.x, ctx.player.y, 800, 2800);
      if (!spot) return null;
      const name = ctx.world.locationAtPixel(spot.x, spot.y)?.name || key;
      return {
        objectives: [reach(spot, `Reach ${name}`)],
        reward: 240, timeLimit: null, districtKey: key,
      };
    },
  },
  {
    id: 'event_rush', category: MissionCategory.EVENT, title: 'Surprise Rush',
    baseReward: 200, minTier: 0, vehicleRequired: true,
    build: (ctx, h) => {
      const spot = h.roadSpotInRing(ctx.player.x, ctx.player.y, 500, 1200);
      if (!spot) return null;
      const dist = Math.hypot(spot.x - ctx.player.x, spot.y - ctx.player.y);
      return {
        objectives: [reach(spot, 'Reach the drop point')],
        reward: 200, timeLimit: Math.round(dist / 160 * 1.3 + 10),
      };
    },
  },
  {
    id: 'event_cache', category: MissionCategory.EVENT, title: 'Hidden Cache',
    baseReward: 170, minTier: 0, vehicleRequired: false,
    build: (ctx, h, rng) => {
      const pts = h.landmarks().filter((p) => Math.hypot(p.x - ctx.player.x, p.y - ctx.player.y) > 500);
      if (!pts.length) return null;
      const pick = pts[Math.floor(rng() * pts.length)];
      return { objectives: [reach(pick, `Find the cache at ${pick.label}`)], reward: 170, timeLimit: null };
    },
  },
  {
    id: 'event_race', category: MissionCategory.EVENT, title: 'Pop-Up Race',
    baseReward: 280, minTier: 0, vehicleRequired: true, delegate: 'race',
    build: () => ({ objectives: [{ kind: 'race', label: 'Win the pop-up race' }], reward: 280, timeLimit: null }),
  },
];
