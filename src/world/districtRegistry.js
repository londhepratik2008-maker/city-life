import { sourceToTile, coreExpandedRect, TARGET_TILES } from './worldSpace.js';

/**
 * Master World Expansion — district/sector registry (Part 4).
 *
 * Provisional source-unit rects are preserved verbatim (`provisionalSource`);
 * authoritative `tiles` rects are those ×8 into expanded tile space, EXCEPT
 * the core sector, whose authoritative rect is the actual preserved city at
 * its anchor (spec: existing geometry takes priority over provisional boxes).
 * Rects are {x0,y0,x1,y1} with max exclusive.
 *
 * `reservedUses` list intended contents; per Part 2, structures are only
 * ever placed when a verified asset exists (`reservations` links RES plots).
 */

const T = (x0, y0, x1, y1) => ({
  x0: sourceToTile(x0), y0: sourceToTile(y0),
  x1: Math.min(TARGET_TILES, sourceToTile(x1 + 1)), y1: Math.min(TARGET_TILES, sourceToTile(y1 + 1)),
});
const P = (x0, y0, x1, y1) => ({ x0, y0, x1, y1 });

export const SECTORS = Object.freeze([
  {
    id: 'SEC-CORE',
    name: 'Existing city core',
    provisionalSource: P(211, 215, 589, 761),
    tiles: coreExpandedRect(), // actual preserved city (320×224) at anchor
    identity: 'Downtown, Residential, Industrial, Entertainment, park and beach — preserved verbatim with all services, shops, safehouses and missions.',
    reservedUses: ['existing districts', 'existing services', 'development buffer inside provisional core box'],
    density: 'as-is (existing city)',
    reservations: [],
  },
  {
    id: 'SEC-AIRPORT',
    name: 'Airport & aviation',
    provisionalSource: P(620, 220, 1200, 760),
    tiles: T(620, 220, 1200, 760),
    identity: 'Flat aviation field east of the core; structures only for verified assets.',
    reservedUses: ['airport terminal', 'hangars', 'aircraft parking', 'runway', 'taxiways', 'access roads', 'maintenance'],
    density: 'very low; mostly open apron/grass',
    reservations: ['RES-01'],
  },
  {
    id: 'SEC-UNIVERSITY',
    name: 'University & civic',
    provisionalSource: P(1210, 220, 2016, 760),
    tiles: T(1210, 220, 2016, 760),
    identity: 'Civic/academic green sector; offices exist as a style, campus buildings do not.',
    reservedUses: ['university campus', 'library', 'civic centre', 'administrative offices', 'campus roads', 'plazas', 'parking', 'green spaces'],
    density: 'low; park-like with reserved plots',
    reservations: ['RES-02'],
  },
  {
    id: 'SEC-PORT',
    name: 'Port & logistics',
    provisionalSource: P(32, 780, 650, 1360),
    tiles: T(32, 780, 650, 1360),
    identity: 'Warehouses/factories (verified styles) + rail freight link; docks only where water/shore assets fit.',
    reservedUses: ['warehouses', 'freight depots', 'industrial facilities', 'docks', 'loading areas', 'logistics roads', 'rail connections'],
    density: 'medium industrial, large yards',
    reservations: [],
  },
  {
    id: 'SEC-SUBURBAN',
    name: 'Suburban expansion',
    provisionalSource: P(660, 780, 1300, 1360),
    tiles: T(660, 780, 1300, 1360),
    identity: 'Low-rise housing growth area using existing house/apartment/shop styles and food-sign restaurants.',
    reservedUses: ['residential streets', 'houses', 'apartments', 'supermarkets (shop style)', 'restaurants', 'small businesses', 'parks', 'bus stops', 'parking'],
    density: 'low-medium residential with green gaps',
    reservations: [],
  },
  {
    id: 'SEC-HILLS',
    name: 'Hills & forest',
    provisionalSource: P(1310, 780, 2016, 1360),
    tiles: T(1310, 780, 2016, 1360),
    identity: 'Natural sector: forest (verified tree packs), rocks, winding roads; sparse settlement only.',
    reservedUses: ['natural terrain', 'forests', 'hills/viewpoints', 'winding roads', 'small settlements', 'visitor areas'],
    density: 'very low; mostly empty land by design',
    reservations: [],
  },
  {
    id: 'SEC-COASTAL',
    name: 'Coastal recreation',
    provisionalSource: P(32, 1370, 1000, 2016),
    tiles: T(32, 1370, 1000, 2016),
    identity: 'Beachfront leisure strip; hotels are RESERVED (no hotel asset), restaurants/venues use existing styles.',
    reservedUses: ['beachfront', 'hotels (reserved)', 'restaurants', 'beach businesses', 'promenade', 'parking', 'recreational areas'],
    density: 'low-medium along shore, empty elsewhere',
    reservations: ['RES-03'],
  },
  {
    id: 'SEC-TRANSPORT',
    name: 'Regional transport terminal',
    provisionalSource: P(1010, 1370, 1500, 2016),
    tiles: T(1010, 1370, 1500, 2016),
    identity: 'Interchange sector: rail station platforms and bus bays exist; terminal/station buildings are RESERVED.',
    reservedUses: ['railway station', 'bus terminal', 'passenger facilities', 'platforms', 'bus bays', 'access roads', 'future subway connections'],
    density: 'medium transport yards, reserved building plots',
    reservations: ['RES-05', 'RES-06', 'RES-07'],
  },
  {
    id: 'SEC-RURAL',
    name: 'Rural outskirts',
    provisionalSource: P(1510, 1370, 2016, 2016),
    tiles: T(1510, 1370, 2016, 2016),
    identity: 'Open countryside: field tiles, scattered farmhouses (house style), scenic roads.',
    reservedUses: ['farms (field tiles)', 'rural settlements', 'small businesses', 'natural terrain', 'scenic roads', 'open countryside'],
    density: 'very low; intentional empty land',
    reservations: [],
  },
  {
    id: 'SEC-NORTH-CORRIDOR',
    name: 'Northern corridor (reserved)',
    provisionalSource: P(32, 32, 2016, 200),
    tiles: T(32, 32, 2016, 200),
    identity: 'Reserved transport/utility corridor across the north; no buildings.',
    reservedUses: ['future road/rail corridor', 'utilities'],
    density: 'empty by design',
    reservations: [],
  },
  {
    id: 'SEC-WEST-CORRIDOR',
    name: 'Western corridor (reserved)',
    provisionalSource: P(32, 201, 200, 775),
    tiles: T(32, 201, 200, 775),
    identity: 'Reserved transport/utility corridor down the west; no buildings.',
    reservedUses: ['future road/rail corridor', 'utilities'],
    density: 'empty by design',
    reservations: [],
  },
]);

const byId = new Map(SECTORS.map((s) => [s.id, s]));

/** Sector containing an expanded tile, or null (unassigned gap = future reserve). */
export function sectorAtTile(ex, ey) {
  for (const s of SECTORS) {
    const r = s.tiles;
    if (ex >= r.x0 && ex < r.x1 && ey >= r.y0 && ey < r.y1) return s;
  }
  return null;
}

export function sectorById(id) { return byId.get(id) || null; }

/** All sectors referencing a Part-2 reservation (e.g. 'RES-01'). */
export function sectorsForReservation(resId) {
  return SECTORS.filter((s) => s.reservations.includes(resId));
}
