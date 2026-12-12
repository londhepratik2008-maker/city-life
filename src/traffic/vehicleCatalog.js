/**
 * Vehicle catalog — every ground car and aircraft extracted from the supplied
 * sprite sheets, each with its own mass, engine, braking and steering numbers
 * so traffic actually *drives* differently instead of sharing one tune.
 *
 * Ground entries are consumed by TrafficManager/TrafficVehicle.
 * Air entries are consumed by AirTrafficManager/AirVehicle.
 *
 * `weight` is the relative spawn chance for civilian traffic (0 = never
 * spawned as civilian; police cars are spawned by the police AI instead).
 */

/** Default collision footprints (px, half extents) by silhouette family. */
const DIM = {
  car: { hw: 11, hl: 21, radius: 13 },
  sport: { hw: 11, hl: 22, radius: 13 },
  buggy: { hw: 14, hl: 23, radius: 15 },
  long: { hw: 14, hl: 27, radius: 16 },
  truck: { hw: 15, hl: 29, radius: 17 },
  police: { hw: 12, hl: 22, radius: 13 },
  policeLong: { hw: 14, hl: 26, radius: 16 },
  bus: { hw: 16, hl: 36, radius: 20 },
};

/**
 * Build a ground vehicle type.
 * @param {string} name  sprite basename
 * @param {string} kind  handling family
 * @param {object} o     physics + spawn tuning
 */
const g = (name, kind, o) => ({
  id: name,
  sprite: `veh_${name}`,
  label: (o.label || name).replace(/_/g, ' '),
  kind,
  mass: o.mass ?? 1,
  maxSpeed: o.maxSpeed,
  acceleration: o.acceleration,
  brake: o.brake,
  turnRate: o.turnRate,
  dims: DIM[o.dim || 'car'],
  weight: o.weight ?? 0,
  isPolice: !!o.isPolice,
});

export const GROUND_TYPES = {
  /* ---------------------------------------------------------- sheet one */
  sport_red: g('sport_red', 'sport', { mass: 0.9, maxSpeed: 118, acceleration: 260, brake: 520, turnRate: 3.3, dim: 'sport', weight: 6 }),
  classic_green: g('classic_green', 'classic', { mass: 1.05, maxSpeed: 92, acceleration: 170, brake: 420, turnRate: 2.7, weight: 9 }),
  truck_olive: g('truck_olive', 'truck', { mass: 2.6, maxSpeed: 70, acceleration: 110, brake: 380, turnRate: 2.0, dim: 'truck', weight: 3 }),
  sport_blue: g('sport_blue', 'sport', { mass: 0.9, maxSpeed: 120, acceleration: 265, brake: 520, turnRate: 3.3, dim: 'sport', weight: 6 }),
  sport_yellow: g('sport_yellow', 'sport', { mass: 0.88, maxSpeed: 124, acceleration: 275, brake: 530, turnRate: 3.4, dim: 'sport', weight: 5 }),
  muscle_orange: g('muscle_orange', 'muscle', { mass: 1.05, maxSpeed: 116, acceleration: 255, brake: 500, turnRate: 3.1, weight: 5 }),
  police_cruiser: g('police_cruiser', 'police', { mass: 1.1, maxSpeed: 128, acceleration: 280, brake: 560, turnRate: 3.3, dim: 'police', weight: 0, isPolice: true }),
  sedan_silver: g('sedan_silver', 'sedan', { mass: 1.0, maxSpeed: 98, acceleration: 180, brake: 430, turnRate: 2.8, weight: 11 }),
  pickup_teal: g('pickup_teal', 'pickup', { mass: 1.8, maxSpeed: 82, acceleration: 140, brake: 400, turnRate: 2.2, dim: 'long', weight: 7 }),
  super_lime: g('super_lime', 'super', { mass: 0.82, maxSpeed: 138, acceleration: 320, brake: 580, turnRate: 3.5, dim: 'sport', weight: 2 }),
  van_maroon: g('van_maroon', 'van', { mass: 1.9, maxSpeed: 76, acceleration: 125, brake: 390, turnRate: 2.2, dim: 'long', weight: 5 }),
  taxi_yellow: g('taxi_yellow', 'taxi', { mass: 1.0, maxSpeed: 100, acceleration: 185, brake: 440, turnRate: 2.9, weight: 10 }),
  buggy_black: g('buggy_black', 'buggy', { mass: 0.95, maxSpeed: 112, acceleration: 240, brake: 500, turnRate: 3.4, dim: 'buggy', weight: 2 }),
  van_white: g('van_white', 'van', { mass: 1.9, maxSpeed: 78, acceleration: 130, brake: 390, turnRate: 2.2, dim: 'long', weight: 5 }),
  buggy_orange: g('buggy_orange', 'buggy', { mass: 0.95, maxSpeed: 110, acceleration: 235, brake: 500, turnRate: 3.3, dim: 'buggy', weight: 2 }),
  roadster_silver: g('roadster_silver', 'sport', { mass: 0.9, maxSpeed: 122, acceleration: 270, brake: 520, turnRate: 3.35, dim: 'sport', weight: 4 }),

  /* ---------------------------------------------------------- sheet two */
  sport_orange: g('sport_orange', 'sport', { mass: 0.9, maxSpeed: 120, acceleration: 270, brake: 520, turnRate: 3.3, dim: 'sport', weight: 6 }),
  sport_lime: g('sport_lime', 'sport', { mass: 0.88, maxSpeed: 126, acceleration: 285, brake: 530, turnRate: 3.4, dim: 'sport', weight: 5 }),
  classic_red: g('classic_red', 'classic', { mass: 1.05, maxSpeed: 94, acceleration: 175, brake: 420, turnRate: 2.7, weight: 8 }),
  offroad_tan: g('offroad_tan', 'offroad', { mass: 1.9, maxSpeed: 80, acceleration: 145, brake: 400, turnRate: 2.2, dim: 'long', weight: 5 }),
  super_white: g('super_white', 'super', { mass: 0.82, maxSpeed: 140, acceleration: 325, brake: 590, turnRate: 3.5, dim: 'sport', weight: 2 }),
  convertible_teal: g('convertible_teal', 'sport', { mass: 0.95, maxSpeed: 112, acceleration: 240, brake: 500, turnRate: 3.1, weight: 5 }),
  sport_pink: g('sport_pink', 'sport', { mass: 0.9, maxSpeed: 118, acceleration: 260, brake: 520, turnRate: 3.3, dim: 'sport', weight: 4 }),
  sport_purple: g('sport_purple', 'sport', { mass: 0.9, maxSpeed: 116, acceleration: 255, brake: 515, turnRate: 3.25, dim: 'sport', weight: 4 }),
  classic_blue: g('classic_blue', 'classic', { mass: 1.05, maxSpeed: 95, acceleration: 180, brake: 425, turnRate: 2.75, weight: 8 }),
  sport_green: g('sport_green', 'sport', { mass: 0.9, maxSpeed: 122, acceleration: 268, brake: 520, turnRate: 3.3, dim: 'sport', weight: 6 }),
  police_interceptor: g('police_interceptor', 'police', { mass: 1.1, maxSpeed: 140, acceleration: 300, brake: 580, turnRate: 3.4, dim: 'police', weight: 0, isPolice: true }),
  sport_lime2: g('sport_lime2', 'sport', { mass: 0.88, maxSpeed: 128, acceleration: 290, brake: 535, turnRate: 3.45, dim: 'sport', weight: 3 }),
  pickup_rust: g('pickup_rust', 'pickup', { mass: 1.8, maxSpeed: 78, acceleration: 135, brake: 395, turnRate: 2.2, dim: 'long', weight: 6 }),
  sedan_dark: g('sedan_dark', 'sedan', { mass: 1.0, maxSpeed: 102, acceleration: 190, brake: 440, turnRate: 2.85, weight: 10 }),
  classic_cream: g('classic_cream', 'classic', { mass: 1.0, maxSpeed: 92, acceleration: 172, brake: 415, turnRate: 2.7, weight: 7 }),
  police_suv: g('police_suv', 'police', { mass: 1.7, maxSpeed: 115, acceleration: 220, brake: 480, turnRate: 2.7, dim: 'policeLong', weight: 0, isPolice: true }),
  classic_purple: g('classic_purple', 'classic', { mass: 1.05, maxSpeed: 90, acceleration: 168, brake: 410, turnRate: 2.7, weight: 7 }),
  sedan_solar: g('sedan_solar', 'sedan', { mass: 1.0, maxSpeed: 96, acceleration: 178, brake: 430, turnRate: 2.85, weight: 8 }),
  super_yellow: g('super_yellow', 'super', { mass: 0.82, maxSpeed: 136, acceleration: 315, brake: 585, turnRate: 3.5, dim: 'sport', weight: 2 }),
  pickup_green: g('pickup_green', 'pickup', { mass: 1.8, maxSpeed: 80, acceleration: 138, brake: 398, turnRate: 2.2, dim: 'long', weight: 6 }),
  sport_copper: g('sport_copper', 'sport', { mass: 0.9, maxSpeed: 117, acceleration: 258, brake: 518, turnRate: 3.3, dim: 'sport', weight: 5 }),
  sedan_black: g('sedan_black', 'sedan', { mass: 1.0, maxSpeed: 101, acceleration: 186, brake: 436, turnRate: 2.85, weight: 10 }),
  buggy_green: g('buggy_green', 'buggy', { mass: 0.95, maxSpeed: 114, acceleration: 245, brake: 505, turnRate: 3.35, dim: 'buggy', weight: 2 }),
  suv_black: g('suv_black', 'suv', { mass: 1.75, maxSpeed: 108, acceleration: 205, brake: 470, turnRate: 2.6, dim: 'long', weight: 6 }),
  // Classic Expansion route bus: weight 0 — never randomly spawned; BusRouteManager places it.
  bus_blue: g('bus_blue', 'bus', { mass: 3.2, maxSpeed: 62, acceleration: 90, brake: 340, turnRate: 1.6, dim: 'bus', weight: 0 }),
};

/** Build an aircraft type. */
const a = (name, kind, o) => ({
  id: name,
  sprite: `air_${name}`,
  label: (o.label || name).replace(/_/g, ' '),
  kind,
  mass: o.mass ?? 1,
  maxSpeed: o.maxSpeed,
  minSpeed: o.minSpeed ?? o.maxSpeed * 0.55,
  acceleration: o.acceleration ?? 80,
  turnRate: o.turnRate,
  altMin: o.altMin,
  altMax: o.altMax,
  climbRate: o.climbRate ?? 30,
  hover: !!o.hover,
  weight: o.weight ?? 1,
});

export const AIR_TYPES = {
  heli_military: a('heli_military', 'heli', { mass: 2.2, maxSpeed: 95, minSpeed: 0, acceleration: 90, turnRate: 1.7, altMin: 110, altMax: 175, hover: true, weight: 4 }),
  heli_rescue: a('heli_rescue', 'heli', { mass: 2.1, maxSpeed: 100, minSpeed: 0, acceleration: 95, turnRate: 1.7, altMin: 115, altMax: 185, hover: true, weight: 4 }),
  heli_tan: a('heli_tan', 'heli', { mass: 2.0, maxSpeed: 92, minSpeed: 0, acceleration: 85, turnRate: 1.6, altMin: 105, altMax: 170, hover: true, weight: 3 }),
  heli_navy: a('heli_navy', 'heli', { mass: 2.0, maxSpeed: 105, minSpeed: 0, acceleration: 100, turnRate: 1.8, altMin: 120, altMax: 195, hover: true, weight: 3 }),
  heli_orange: a('heli_orange', 'heli', { mass: 2.0, maxSpeed: 98, minSpeed: 0, acceleration: 92, turnRate: 1.7, altMin: 110, altMax: 180, hover: true, weight: 3 }),
  heli_blue: a('heli_blue', 'heli', { mass: 2.0, maxSpeed: 102, minSpeed: 0, acceleration: 96, turnRate: 1.7, altMin: 115, altMax: 185, hover: true, weight: 3 }),
  heli_olive: a('heli_olive', 'heli', { mass: 2.4, maxSpeed: 88, minSpeed: 0, acceleration: 80, turnRate: 1.5, altMin: 100, altMax: 165, hover: true, weight: 3 }),
  heli_gray: a('heli_gray', 'heli', { mass: 2.0, maxSpeed: 108, minSpeed: 0, acceleration: 100, turnRate: 1.8, altMin: 125, altMax: 200, hover: true, weight: 3 }),

  plane_fighter_ww2: a('plane_fighter_ww2', 'plane', { mass: 2.8, maxSpeed: 155, minSpeed: 95, acceleration: 70, turnRate: 0.8, altMin: 210, altMax: 300, weight: 2 }),
  airliner_white: a('airliner_white', 'airliner', { mass: 5.0, maxSpeed: 205, minSpeed: 150, acceleration: 40, turnRate: 0.45, altMin: 300, altMax: 400, weight: 2 }),
  plane_twin_orange: a('plane_twin_orange', 'plane', { mass: 3.2, maxSpeed: 165, minSpeed: 105, acceleration: 60, turnRate: 0.7, altMin: 220, altMax: 310, weight: 2 }),
  airliner_white2: a('airliner_white2', 'airliner', { mass: 5.0, maxSpeed: 210, minSpeed: 155, acceleration: 42, turnRate: 0.45, altMin: 310, altMax: 410, weight: 2 }),
  jet_gray: a('jet_gray', 'jet', { mass: 3.6, maxSpeed: 260, minSpeed: 175, acceleration: 90, turnRate: 0.55, altMin: 330, altMax: 440, weight: 1 }),
  biplane_yellow: a('biplane_yellow', 'plane', { mass: 1.8, maxSpeed: 130, minSpeed: 80, acceleration: 75, turnRate: 0.9, altMin: 180, altMax: 250, weight: 2 }),
  plane_twin_teal: a('plane_twin_teal', 'plane', { mass: 3.0, maxSpeed: 160, minSpeed: 100, acceleration: 62, turnRate: 0.72, altMin: 215, altMax: 305, weight: 2 }),
  biplane_yellow2: a('biplane_yellow2', 'biplane', { mass: 1.6, maxSpeed: 125, minSpeed: 78, acceleration: 78, turnRate: 0.95, altMin: 175, altMax: 245, weight: 2 }),
};

/** Police-appropriate types, most common first. */
export const POLICE_TYPES = [
  GROUND_TYPES.police_cruiser,
  GROUND_TYPES.police_cruiser,
  GROUND_TYPES.police_interceptor,
  GROUND_TYPES.police_suv,
];

/* ----------------------------------------------------- weighted picking --- */
function makeTable(types) {
  const list = Object.values(types).filter((t) => t.weight > 0);
  let total = 0;
  const cumulative = list.map((t) => {
    total += t.weight;
    return { type: t, upto: total };
  });
  return { entries: cumulative, total };
}

const GROUND_TABLE = makeTable(GROUND_TYPES);
const AIR_TABLE = makeTable(AIR_TYPES);

function pick(table) {
  let roll = Math.random() * table.total;
  for (const entry of table.entries) {
    if (roll < entry.upto) return entry.type;
  }
  return table.entries.length ? table.entries[table.entries.length - 1].type : null;
}

/** Random civilian ground vehicle (weighted by real-world frequency). */
export const pickGroundType = () => pick(GROUND_TABLE);

/** Random aircraft (weighted toward helicopters). */
export const pickAirType = () => pick(AIR_TABLE);

export const GROUND_TYPE_COUNT = Object.keys(GROUND_TYPES).length;
export const AIR_TYPE_COUNT = Object.keys(AIR_TYPES).length;
