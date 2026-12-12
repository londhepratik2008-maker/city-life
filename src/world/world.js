import { generateCity } from './cityGenerator.js';
import { layRailway } from './railway.js';
import { TileType } from './tileTypes.js';

const PROP_CELL = 8; // tiles per spatial bucket
const BUILDING_CELL = 6;

/**
 * Wraps the raw generated grid with fast spatial lookups used by the renderer.
 * The grid itself stays plain typed arrays — no per-frame allocations needed.
 */
export class World {
  constructor(city) {
    Object.assign(this, city);
    this.tileSize = city.tileSize || 32;
    this.pixelWidth = this.width * this.tileSize;
    this.pixelHeight = this.height * this.tileSize;
    this._buildPropIndex();
    this._buildBuildingIndex();
  }

  _buildPropIndex() {
    this.propBuckets = new Map();
    for (const prop of this.props) {
      const bx = Math.floor(prop.tx / PROP_CELL);
      const by = Math.floor(prop.ty / PROP_CELL);
      const key = bx + ':' + by;
      let bucket = this.propBuckets.get(key);
      if (!bucket) {
        bucket = [];
        this.propBuckets.set(key, bucket);
      }
      bucket.push(prop);
    }
  }

  _buildBuildingIndex() {
    this.buildingBuckets = new Map();
    for (const building of this.buildings) {
      const minX = Math.floor(building.x / BUILDING_CELL);
      const minY = Math.floor(building.y / BUILDING_CELL);
      const maxX = Math.floor((building.x + building.w - 1) / BUILDING_CELL);
      const maxY = Math.floor((building.y + building.h - 1) / BUILDING_CELL);
      for (let by = minY; by <= maxY; by++) {
        for (let bx = minX; bx <= maxX; bx++) {
          const key = bx + ':' + by;
          let bucket = this.buildingBuckets.get(key);
          if (!bucket) {
            bucket = [];
            this.buildingBuckets.set(key, bucket);
          }
          bucket.push(building);
        }
      }
    }
  }

  /** Props whose home tile is inside the pixel rect (plus one bucket of slack). */
  propsNear(left, top, right, bottom) {
    const minBX = Math.floor(left / this.tileSize / PROP_CELL) - 1;
    const maxBX = Math.floor(right / this.tileSize / PROP_CELL) + 1;
    const minBY = Math.floor(top / this.tileSize / PROP_CELL) - 1;
    const maxBY = Math.floor(bottom / this.tileSize / PROP_CELL) + 1;
    const result = [];
    for (let by = minBY; by <= maxBY; by++) {
      for (let bx = minBX; bx <= maxBX; bx++) {
        const bucket = this.propBuckets.get(bx + ':' + by);
        if (bucket) result.push(...bucket);
      }
    }
    return result;
  }

  /** Buildings that overlap the pixel rect (buckets may return duplicates). */
  buildingsNear(left, top, right, bottom) {
    const minBX = Math.floor(left / this.tileSize / BUILDING_CELL) - 1;
    const maxBX = Math.floor(right / this.tileSize / BUILDING_CELL) + 1;
    const minBY = Math.floor(top / this.tileSize / BUILDING_CELL) - 1;
    const maxBY = Math.floor(bottom / this.tileSize / BUILDING_CELL) + 1;
    const seen = new Set();
    const result = [];
    for (let by = minBY; by <= maxBY; by++) {
      for (let bx = minBX; bx <= maxBX; bx++) {
        const bucket = this.buildingBuckets.get(bx + ':' + by);
        if (!bucket) continue;
        for (const building of bucket) {
          if (seen.has(building)) continue;
          seen.add(building);
          result.push(building);
        }
      }
    }
    return result;
  }

  parkingNear(left, top, right, bottom) {
    const result = [];
    for (const lot of this.parkingLots) {
      const lx = lot.x * this.tileSize;
      const ly = lot.y * this.tileSize;
      const lw = lot.w * this.tileSize;
      const lh = lot.h * this.tileSize;
      if (lx < right && lx + lw > left && ly < bottom && ly + lh > top) {
        result.push(lot);
      }
    }
    return result;
  }

  /** Bounding rect of the nearest road/beach/park within a 40px probe. */
  surfaceAround(px, py) {
    const tx = Math.floor(px / this.tileSize);
    const ty = Math.floor(py / this.tileSize);
    return {
      tile: this.tileAt(tx, ty),
      onRoad: this.tileAt(tx, ty) === TileType.ROAD,
      onBeach: this.zoneAt(tx, ty) === 6,
    };
  }

  get spawnPixel() {
    return { x: this.spawn.x, y: this.spawn.y };
  }
}

export function createWorld(options = {}) {
  const city = generateCity(options);
  layRailway(city); // Classic Expansion surface railway (deterministic corridor)
  return new World(city);
}
