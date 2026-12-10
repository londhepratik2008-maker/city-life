import { Zone } from './tileTypes.js';

/**
 * District definitions, bounds and map colours. The park overlaps the
 * residential quadrant intentionally — it is checked first everywhere.
 */
export const DISTRICTS = {
  downtown: {
    zone: Zone.DOWNTOWN,
    name: 'Downtown',
    sub: 'Commercial District',
    color: '#6f9fd4',
    mapColor: '#587da6',
  },
  residential: {
    zone: Zone.RESIDENTIAL,
    name: 'Residential',
    sub: 'Neighbourhood',
    color: '#7fbd73',
    mapColor: '#5f9457',
  },
  industrial: {
    zone: Zone.INDUSTRIAL,
    name: 'Industrial',
    sub: 'Dockyards & Factories',
    color: '#c59b62',
    mapColor: '#967145',
  },
  entertainment: {
    zone: Zone.ENTERTAINMENT,
    name: 'Entertainment',
    sub: 'Shops & Nightlife',
    color: '#d67f9f',
    mapColor: '#a65f7b',
  },
  park: {
    zone: Zone.PARK,
    name: 'Greenhaven Park',
    sub: 'City Park',
    color: '#78c46e',
    mapColor: '#4f8a4d',
  },
  beach: {
    zone: Zone.BEACH,
    name: 'Sunset Beach',
    sub: 'Coastal Promenade',
    color: '#e2c06a',
    mapColor: '#c4a35b',
  },
};

/**
 * Rectangles are in tiles, inclusive/exclusive like canvas rects.
 *
 * The layout is defined at the reference size (208×148) and scaled
 * proportionally to the requested world size, so the city design — district
 * split lines, park position, beach band — is identical at any world size.
 */
export const REF_WIDTH = 208;
export const REF_HEIGHT = 148;

export function layoutFor(width, height) {
  const sx = width / REF_WIDTH;
  const sy = height / REF_HEIGHT;
  const X = (v) => Math.round(v * sx);
  const Y = (v) => Math.round(v * sy);
  const parkX = X(144);
  const parkY = Y(10);
  return {
    splitX: X(102), // downtown|residential and industrial|entertainment line
    midY: Y(64), // north|south district line (central horizontal road)
    beachStartY: Y(121),
    waterfrontY: Y(117), // named sub-area threshold (coastal road)
    docksY: Y(106), // industrial sub-area threshold
    stripY: Y(104), // entertainment sub-area threshold
    eastRingX: width - 7,
    park: {
      x: parkX,
      y: parkY,
      w: width - 7 - parkX, // runs up to the east ring road
      h: Y(43) - parkY,
    },
  };
}

/** Reference-size layout, kept for callers that only need the defaults. */
export const PARK_RECT = layoutFor(REF_WIDTH, REF_HEIGHT).park;
export const BEACH_START_Y = layoutFor(REF_WIDTH, REF_HEIGHT).beachStartY;

export const ZONE_BY_ID = Object.fromEntries(
  Object.values(DISTRICTS).map((d) => [d.zone, d]),
);

/** Golf-cart-level zone lookup used while generating the world. */
export function zoneAtTile(tx, ty, width, height) {
  if (tx < 0 || ty < 0 || tx >= width || ty >= height) return Zone.NONE;
  const L = layoutFor(width, height);
  if (ty >= L.beachStartY) return Zone.BEACH;
  if (
    tx >= L.park.x &&
    tx < L.park.x + L.park.w &&
    ty >= L.park.y &&
    ty < L.park.y + L.park.h
  ) {
    return Zone.PARK;
  }
  if (ty < L.midY) return tx < L.splitX ? Zone.DOWNTOWN : Zone.RESIDENTIAL;
  return tx < L.splitX ? Zone.INDUSTRIAL : Zone.ENTERTAINMENT;
}

/** Human location for the HUD, including a couple of named sub-areas. */
export function locationAtTile(tx, ty, width, height) {
  const L = layoutFor(width, height);
  if (tx < 0 || ty < 0 || tx >= width || ty >= height) {
    return { name: 'City Limits', sub: 'Off the map', color: '#aeb5b3', key: 'edge' };
  }
  if (ty >= L.beachStartY) {
    return { ...DISTRICTS.beach, key: 'beach' };
  }
  if (ty >= L.waterfrontY) {
    return {
      name: 'The Waterfront',
      sub: 'Coastal Road',
      color: '#e2c06a',
      key: 'waterfront',
    };
  }
  if (
    tx >= L.park.x &&
    tx < L.park.x + L.park.w &&
    ty >= L.park.y &&
    ty < L.park.y + L.park.h
  ) {
    return { ...DISTRICTS.park, key: 'park' };
  }
  if (ty < L.midY) {
    return tx < L.splitX
      ? { ...DISTRICTS.downtown, key: 'downtown' }
      : { ...DISTRICTS.residential, key: 'residential' };
  }
  if (tx < L.splitX) {
    if (ty >= L.docksY) {
      return {
        name: 'Dockyards',
        sub: 'Industrial Waterfront',
        color: '#c59b62',
        key: 'docks',
      };
    }
    return { ...DISTRICTS.industrial, key: 'industrial' };
  }
  if (ty >= L.stripY) {
    return {
      name: 'Sunset Strip',
      sub: 'Beachfront Entertainment',
      color: '#d67f9f',
      key: 'strip',
    };
  }
  return { ...DISTRICTS.entertainment, key: 'entertainment' };
}
