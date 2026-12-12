import { TileType } from '../world/tileTypes.js';

/**
 * Phase 7 interaction targeting: vehicle doors, building entrances and
 * shops. Pure queries over world + vehicle lists — no input, mode or
 * economy state lives here, so PlayerController owns the decisions and
 * this module stays unit-testable.
 *
 * An interactable is { kind, label, x, y, dist, vehicle?, building? } with
 * kind in 'vehicle' | 'lockedVehicle' | 'wreck' | 'ownCar' | 'shop' |
 * 'building' | 'station'. The nearest candidate within range wins.
 */

export const INTERACT_RANGE = Object.freeze({
  vehicleDoor: 56,
  building: 62,
  station: 58,
});

const titleCase = (s) => String(s || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

/** Deterministic GTA-style plate from a vehicle id, e.g. id 1237 -> "KXQ-427". */
export function plateFor(id) {
  let h = (Math.floor(Math.abs(id || 0)) * 2654435761) >>> 0;
  const letter = () => { h = (h * 1103515245 + 12345) >>> 0; return String.fromCharCode(65 + (h % 26)); };
  const digit = () => { h = (h * 1103515245 + 12345) >>> 0; return String(h % 10); };
  return `${letter()}${letter()}${letter()}-${digit()}${digit()}${digit()}`;
}

/** Human vehicle name: catalog label when present, else the type id. */
export function vehicleName(vehicle) {
  if (!vehicle) return 'Vehicle';
  if (vehicle.isPlayerCar) return 'Your Car';
  const t = vehicle.type;
  if (t && t.label) return titleCase(t.label);
  if (vehicle.typeId && vehicle.typeId !== 'generic') return titleCase(vehicle.typeId);
  if (vehicle.isPolice) return 'Police Cruiser';
  return 'Car';
}

export function vehiclePlate(vehicle) {
  if (vehicle && vehicle.isPlayerCar) return 'YOU-001';
  return plateFor(vehicle && vehicle.id);
}

/**
 * Door-side standing points for a vehicle (left, right, front, back),
 * ordered by distance from (px,py). Returned points are NOT guaranteed
 * walkable — callers filter with character.canStand / world checks.
 */
export function doorPoints(vehicle, halfWidth, px, py) {
  const fx = Math.sin(vehicle.angle || 0);
  const fy = -Math.cos(vehicle.angle || 0);
  const rx = Math.cos(vehicle.angle || 0);
  const ry = Math.sin(vehicle.angle || 0);
  const hw = (halfWidth ?? vehicle.halfWidth ?? 12) + 15;
  const hl = (vehicle.halfLength ?? 21) + 12;
  const sides = [
    { x: vehicle.x - rx * hw, y: vehicle.y - ry * hw }, // left door
    { x: vehicle.x + rx * hw, y: vehicle.y + ry * hw }, // right door
    { x: vehicle.x + fx * hl, y: vehicle.y + fy * hl }, // bonnet
    { x: vehicle.x - fx * hl, y: vehicle.y - fy * hl }, // boot
  ];
  return sides
    .map((p) => ({ ...p, dist: Math.hypot(p.x - px, p.y - py) }))
    .sort((a, b) => a.dist - b.dist);
}

/**
 * Entrance point of a building: the walkable tile just outside its
 * perimeter closest to (px,py). Cached on the building object.
 * Buildings are tile-space rects {x,y,w,h} with a style + sign.
 */
export function buildingEntrance(world, building, px, py) {
  // Deliberately NOT cached on the building: the nearest perimeter tile
  // depends on where the player stands. Caching the first result pinned
  // prompts to whichever side happened to be queried first (often the
  // far side at designation time). The scan is O(perimeter) and the
  // finder only runs it for buildings near the player.
  const ts = world.tileSize;
  let best = null;
  let bestDist = Infinity;
  const consider = (tx, ty) => {
    if (world.isSolidAtPixel((tx + 0.5) * ts, (ty + 0.5) * ts)) return;
    const ex = (tx + 0.5) * ts;
    const ey = (ty + 0.5) * ts;
    const d = Math.hypot(ex - px, ey - py);
    if (d < bestDist) { bestDist = d; best = { x: ex, y: ey, tx, ty }; }
  };
  for (let x = building.x; x < building.x + building.w; x++) {
    consider(x, building.y - 1); // north edge
    consider(x, building.y + building.h); // south edge
  }
  for (let y = building.y; y < building.y + building.h; y++) {
    consider(building.x - 1, y); // west edge
    consider(building.x + building.w, y); // east edge
  }
  return best;
}

export function buildingName(building) {
  if (building.sign) return titleCase(building.sign);
  const style = building.style || 'building';
  return titleCase(style === 'house' ? 'house' : style);
}

/**
 * Nearest interactable to (px,py).
 * @param world city world
 * @param opts { ownCar, enterableVehicles, lockedVehicles, wreckVehicles, px, py }
 *   ownCar: the PlayerCar facade (or null when it is the current vehicle)
 *   enterable/locked/wreck: TrafficVehicle lists split by the caller
 *   (Game knows which manager owns what).
 */
export function findInteractable(world, { px, py, ownCar = null, enterableVehicles = [], lockedVehicles = [], wreckVehicles = [] }) {
  const candidates = [];

  const considerVehicle = (v, kind, halfWidth) => {
    if (!v || !Number.isFinite(v.x)) return;
    const door = doorPoints(v, halfWidth, px, py)[0];
    if (!door || door.dist > INTERACT_RANGE.vehicleDoor) return;
    const name = vehicleName(v);
    const plate = vehiclePlate(v);
    const label =
      kind === 'ownCar' ? `Enter ${name} · ${plate}`
      : kind === 'lockedVehicle' ? `${name} · ${plate} — LOCKED`
      : kind === 'wreck' ? `${name} · ${plate} — WRECKED`
      : `Enter ${name} · ${plate}`;
    candidates.push({ kind, label, x: door.x, y: door.y, dist: door.dist, vehicle: v });
  };

  if (ownCar) considerVehicle({ ...ownCar, isPlayerCar: true, x: ownCar.x, y: ownCar.y, angle: ownCar.angle, halfWidth: 12, halfLength: 23 }, 'ownCar', 12);
  for (const v of enterableVehicles) considerVehicle(v, 'vehicle');
  for (const v of lockedVehicles) considerVehicle(v, 'lockedVehicle');
  for (const v of wreckVehicles) considerVehicle(v, 'wreck');

  // Classic Expansion transit points (entrance-only locations, no building).
  for (const loc of world.locations || []) {
    if (loc.kind !== 'busStop' && loc.kind !== 'railStation' && loc.kind !== 'subwayEntrance') continue;
    const e = loc.entrance;
    if (!e) continue;
    const d = Math.hypot(e.x - px, e.y - py);
    if (d > 72) continue;
    const label = loc.kind === 'busStop' ? `${loc.name} — bus times`
      : loc.kind === 'railStation' ? `${loc.name} — board train`
      : 'Subway Entrance — ride the subway';
    candidates.push({ kind: loc.kind, label, x: e.x, y: e.y, dist: d, location: loc });
  }

  // Police stations (designated points on walkable ground by the road network).
  for (const s of world.policeStations || []) {
    const d = Math.hypot(s.x - px, s.y - py);
    if (d <= INTERACT_RANGE.station) {
      candidates.push({ kind: 'station', label: 'Police Station — check in', x: s.x, y: s.y, dist: d });
    }
  }

  // Buildings/shops near the player (spatial buckets + slack via buildingsNear).
  const near = world.buildingsNear(px - 120, py - 120, px + 120, py + 120);
  for (const b of near) {
    // Phase 8: designated locations use their PINNED road-side entrance.
    // Recomputing the nearest perimeter tile here let a neighbouring
    // building win ties (e.g. safehouses showing as generic "House").
    const loc = world.locationByBuilding && world.locationByBuilding.get(b);
    const e = loc ? loc.entrance : buildingEntrance(world, b, px, py);
    if (!e) continue;
    const d = Math.hypot(e.x - px, e.y - py);
    if (d > INTERACT_RANGE.building) continue;
    if (loc) {
      candidates.push({
        kind: loc.kind,
        label: `Enter ${loc.name}`,
        x: e.x, y: e.y, dist: d, building: b, location: loc,
      });
      continue;
    }
    const isShop = b.style === 'shop';
    candidates.push({
      kind: isShop ? 'shop' : 'building',
      label: isShop ? `Enter ${buildingName(b)}` : `Enter ${buildingName(b)}`,
      x: e.x, y: e.y, dist: d, building: b,
    });
  }

  // Phase 8 parking lots: prompt when standing in/against a lot rect.
  for (const lot of world.parkingLots || []) {
    const ts = world.tileSize;
    const lx = lot.x * ts;
    const ly = lot.y * ts;
    const cx = Math.max(lx, Math.min(lx + lot.w * ts, px));
    const cy = Math.max(ly, Math.min(ly + lot.h * ts, py));
    const d = Math.hypot(cx - px, cy - py);
    if (d <= 14) {
      candidates.push({ kind: 'parking', label: 'Parking Lot — vehicle storage', x: cx, y: cy, dist: d, lot });
    }
  }

  if (!candidates.length) return null;
  candidates.sort((a, b) => a.dist - b.dist);
  return candidates[0];
}

/** Small helper for callers: is this world tile walkable ground for a person? */
export function isPersonTile(world, tx, ty) {
  return !world.isSolidTile(tx, ty) && world.tileAt(tx, ty) !== TileType.WATER;
}
