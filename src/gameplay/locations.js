import { buildingEntrance, isPersonTile } from '../player/interactions.js';
import { TileType } from '../world/tileTypes.js';

/**
 * locations (Phase 8) — designates selected buildings as functional
 * places: gas stations, garages, hospitals, restaurants, dealerships,
 * safehouses. Shops keep their existing style-based handling; food-sign
 * shops become restaurants. Designation is deterministic (seeded by the
 * world seed + building seed) and spread out (min separation), and every
 * chosen building is guaranteed a standable entrance.
 *
 * Attached to the world by Game: world.locations = [{kind,name,building,
 * entrance,fuelPrice?}], world.locationByBuilding = Map(building -> loc).
 * The interaction finder reads the map; panels/actions live in Game.
 */

export const LocationKind = Object.freeze({
  GAS: 'gas',
  GARAGE: 'garage',
  HOSPITAL: 'hospital',
  RESTAURANT: 'restaurant',
  DEALERSHIP: 'dealership',
  SAFEHOUSE: 'safehouse',
  SHOP: 'shop',
  PARKING: 'parking',
  STATION: 'station',
  // Classic Expansion transit points (entrance-only: no building attached).
  BUS_STOP: 'busStop',
  RAIL_STATION: 'railStation',
  SUBWAY: 'subwayEntrance',
});

const FOOD_SIGNS = new Set(['DINER', 'CAFE', 'SUSHI', 'TACOS', 'BAKERY', 'DELI', 'MARKET', 'PIZZA', 'SCOOPS']);
const GAS_NAMES = ['FuelCo', 'Octane', 'PetroMax', 'QuickFuel', 'GasGo'];
const GARAGE_NAMES = ['AutoCare', 'Wrench Works', 'ProFix Garage', 'Torque Shop'];
const HOSPITAL_NAMES = ['City Hospital', 'General Hospital', 'St. Mercy Hospital'];
const DEALER_NAMES = ['Premium Motors', 'City Cars', 'Luxury Lot'];
const SAFEHOUSE_NAMES = ['Maple Street Home', 'Hideout', 'Your Place'];

const LOCATION_TITLES = {
  gas: 'GAS STATION',
  garage: 'GARAGE',
  hospital: 'HOSPITAL',
  restaurant: 'RESTAURANT',
  dealership: 'DEALERSHIP',
  safehouse: 'SAFEHOUSE',
  parking: 'PARKING LOT',
  station: 'POLICE STATION',
  busStop: 'BUS STOP',
  railStation: 'RAIL STATION',
  subwayEntrance: 'SUBWAY',
};

export function locationTitle(kind) {
  return LOCATION_TITLES[kind] || String(kind || '').toUpperCase();
}

/** Dealership catalogue (type ids from the Phase 6 ground pack). */
export const DEALER_MODELS = Object.freeze([
  { typeId: 'sedan_silver', label: 'Grandon Sedan', price: 650, unlockAt: 0 },
  { typeId: 'pickup_teal', label: 'Hauler Pickup', price: 950, unlockAt: 2 },
  { typeId: 'sedan_black', label: 'Executive Sedan', price: 1100, unlockAt: 5 },
  { typeId: 'sport_red', label: 'Velocity Sport', price: 1500, unlockAt: 9 },
]);

function seededRand(seed) {
  let s = (seed >>> 0) || 1;
  return () => {
    s = (s * 1103515245 + 12345) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

function entranceNearRoad(world, building) {
  // Scan every perimeter tile and return one (preferring the south edge)
  // with a road within 2 tiles — a centre-closest entrance often faces
  // a garden/block interior with no road nearby.
  const ts = world.tileSize;
  const perim = [];
  for (let x = building.x; x < building.x + building.w; x++) {
    perim.push({ tx: x, ty: building.y + building.h, side: 0 });
    perim.push({ tx: x, ty: building.y - 1, side: 1 });
  }
  for (let y = building.y; y < building.y + building.h; y++) {
    perim.push({ tx: building.x - 1, ty: y, side: 2 });
    perim.push({ tx: building.x + building.w, ty: y, side: 2 });
  }
  perim.sort((a, b) => a.side - b.side);
  for (const { tx, ty } of perim) {
    const ex = (tx + 0.5) * ts;
    const ey = (ty + 0.5) * ts;
    if (world.isSolidAtPixel(ex, ey)) continue;
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        if (world.tileAt(tx + dx, ty + dy) === TileType.ROAD) return { x: ex, y: ey, tx, ty };
      }
    }
  }
  return null;
}

export function designateLocations(world) {
  const ts = world.tileSize;
  const rand = seededRand((world.seed || 0xc17f2026) ^ 0x1a77e5);
  const byBuilding = new Map();
  const locations = [];
  const takenCentres = [];

  const centreOf = (b) => ({ x: (b.x + b.w / 2) * ts, y: (b.y + b.h / 2) * ts });
  const farEnough = (b, minDist) => {
    const c = centreOf(b);
    return takenCentres.every((t) => Math.hypot(t.x - c.x, t.y - c.y) >= minDist);
  };
  const shuffled = (list) => {
    const arr = [...list];
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  };

  function assign(kind, candidates, count, { minDist = 700, requireRoad = false, nameFor } = {}) {
    let placed = 0;
    for (const b of shuffled(candidates)) {
      if (placed >= count) break;
      if (byBuilding.has(b) || !farEnough(b, minDist)) continue;
      // Prefer a road-facing entrance for every kind (pinned in the
      // finder); fall back to the centre-closest perimeter tile.
      const e = entranceNearRoad(world, b) || buildingEntrance(world, b, centreOf(b).x, centreOf(b).y);
      if (!e || !isPersonTile(world, e.tx, e.ty)) continue;
      const loc = {
        kind,
        name: nameFor(b, placed),
        building: b,
        entrance: e,
        x: e.x,
        y: e.y,
      };
      if (kind === LocationKind.GAS) loc.fuelPrice = Math.round((0.9 + rand() * 0.7) * 100) / 100;
      byBuilding.set(b, loc);
      locations.push(loc);
      takenCentres.push(centreOf(b));
      placed++;
    }
    return placed;
  }

  const buildings = world.buildings || [];
  const centre = (b) => centreOf(b);

  // Restaurants: food-sign shops (deterministic share of them).
  assign(LocationKind.RESTAURANT, buildings.filter((b) => b.style === 'shop' && b.sign && FOOD_SIGNS.has(String(b.sign).toUpperCase())),
    8, { minDist: 500, nameFor: (b) => String(b.sign).toUpperCase() });

  assign(LocationKind.GAS, buildings.filter((b) => b.style === 'warehouse' || b.style === 'shop' || b.style === 'factory'),
    6, { minDist: 900, requireRoad: true, nameFor: (_b, i) => `${GAS_NAMES[i % GAS_NAMES.length]} #${i + 1}` });

  assign(LocationKind.GARAGE, buildings.filter((b) => b.district === 'industrial' || b.style === 'warehouse' || b.style === 'factory'),
    4, { minDist: 900, requireRoad: true, nameFor: (_b, i) => GARAGE_NAMES[i % GARAGE_NAMES.length] });

  assign(LocationKind.HOSPITAL, buildings.filter((b) => (b.style === 'tower' || b.style === 'office' || b.style === 'glass') && b.w * b.h >= 18),
    3, { minDist: 1400, nameFor: (_b, i) => HOSPITAL_NAMES[i % HOSPITAL_NAMES.length] });

  assign(LocationKind.DEALERSHIP, buildings.filter((b) => (b.style === 'glass' || b.style === 'office' || b.style === 'shop' || b.style === 'tower') && b.w >= 4),
    3, { minDist: 900, requireRoad: true, nameFor: (_b, i) => DEALER_NAMES[i % DEALER_NAMES.length] });

  // Safehouses: houses; one closest to spawn first, then spread.
  const houses = buildings.filter((b) => b.style === 'house');
  houses.sort((a, b) => {
    const d = (x) => Math.hypot(centre(x).x - world.spawn.x, centre(x).y - world.spawn.y);
    return d(a) - d(b);
  });
  assign(LocationKind.SAFEHOUSE, houses, 3, { minDist: 1100, nameFor: (_b, i) => SAFEHOUSE_NAMES[i % SAFEHOUSE_NAMES.length] });

  // Classic Expansion transit points. Entrance-only locations (building
  // stays null): the interaction finder surfaces them by proximity.
  const transit = (kind, name, x, y, extra = {}) => {
    const loc = { kind, name, building: null, entrance: { x, y, tx: Math.floor(x / ts), ty: Math.floor(y / ts) }, x, y, ...extra };
    locations.push(loc);
    return loc;
  };
  // Bus stops: the four procedural busStop props the generator placed.
  (world.props || []).filter((p) => p.type === 'busStop').forEach((p, i) => {
    transit(LocationKind.BUS_STOP, `Bus Stop #${i + 1}`, p.x, p.y, { tx: p.tx, ty: p.ty });
  });
  // Rail stations: platform points laid by world/railway.js.
  for (const s of (world.rail && world.rail.stations) || []) {
    transit(LocationKind.RAIL_STATION, s.name, s.x, s.y, { tx: s.tx, ty: s.ty, station: s });
  }
  // Subway entrances: three parking-lot centres, spread across the city.
  const lots = world.parkingLots || [];
  const picks = [0, Math.floor(lots.length / 2), lots.length - 1].filter((v, i, a) => lots[v] && a.indexOf(v) === i);
  for (const i of picks) {
    const lot = lots[i];
    transit(LocationKind.SUBWAY, 'Subway Entrance', (lot.x + lot.w / 2) * ts, (lot.y + lot.h / 2) * ts);
  }

  world.locations = locations;
  world.locationByBuilding = byBuilding;
  return locations;
}
