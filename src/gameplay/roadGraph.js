import { TileType } from '../world/tileTypes.js';

/** Heading index for an axis-aligned step from tile a to adjacent tile b. */
export function headingBetween(a, b) {
  if (b.x > a.x) return 1; // East
  if (b.x < a.x) return 3; // West
  if (b.y > a.y) return 2; // South
  return 0; // North
}

/**
 * Road tile graph + A* pathfinding over the generated city's road network
 * (Phase 4). Nodes are road tiles; edges are 4-directional steps between
 * adjacent road tiles. Used by police pursuit (and available to future
 * systems such as taxi/navigation routing). The grid is static — the
 * world road layout never changes at runtime — so it is indexed once.
 */
export class RoadGraph {
  constructor(world) {
    this.world = world;
    this.width = world.width;
    this.height = world.height;
    this.tileSize = world.tileSize;
    const size = world.width * world.height;
    this.road = new Uint8Array(size);
    // Reused A* buffers with call stamps (avoids reallocating per search).
    this._g = new Float64Array(size);
    this._f = new Float64Array(size);
    this._parent = new Int32Array(size);
    this._stamp = new Int32Array(size);
    this._callId = 0;

    const ts = this.tileSize;
    for (let y = 0; y < world.height; y++) {
      for (let x = 0; x < world.width; x++) {
        if (world.tileAt(x, y) !== TileType.ROAD) continue;
        if (world.isSolidAtPixel((x + 0.5) * ts, (y + 0.5) * ts)) continue;
        this.road[y * world.width + x] = 1;
      }
    }
  }

  idx(x, y) {
    return y * this.width + x;
  }

  isRoad(x, y) {
    return x >= 0 && y >= 0 && x < this.width && y < this.height && this.road[this.idx(x, y)] === 1;
  }

  /** Nearest road tile to (tx,ty) within maxRadius tiles (ring search). */
  snapToRoad(tx, ty, maxRadius = 14) {
    tx = Math.round(tx);
    ty = Math.round(ty);
    if (this.isRoad(tx, ty)) return { x: tx, y: ty };
    for (let r = 1; r <= maxRadius; r++) {
      let best = null;
      let bestD = Infinity;
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const nx = tx + dx;
          const ny = ty + dy;
          if (!this.isRoad(nx, ny)) continue;
          const d = dx * dx + dy * dy;
          if (d < bestD) {
            bestD = d;
            best = { x: nx, y: ny };
          }
        }
      }
      if (best) return best;
    }
    return null;
  }

  /**
   * A* shortest path between road tiles. Returns an array of {x,y} tiles
   * from start (inclusive) to goal (inclusive), or null if unreachable.
   * Start/goal are snapped to the nearest road tile first.
   */
  findPath(start, goal, maxRadius = 14) {
    const s = this.snapToRoad(start.x, start.y, maxRadius);
    const g = this.snapToRoad(goal.x, goal.y, maxRadius);
    if (!s || !g) return null;
    const W = this.width;
    const H = this.height;
    const startIdx = this.idx(s.x, s.y);
    const goalIdx = this.idx(g.x, g.y);
    if (startIdx === goalIdx) return [s];

    const call = ++this._callId;
    const { _g: gScore, _f: fScore, _parent: parent, _stamp: stamp } = this;
    const heuristic = (x, y) => Math.abs(x - g.x) + Math.abs(y - g.y);

    // Binary min-heap of tile indices keyed by fScore.
    const heap = [startIdx];
    stamp[startIdx] = call;
    gScore[startIdx] = 0;
    fScore[startIdx] = heuristic(s.x, s.y);
    parent[startIdx] = -1;
    const less = (a, b) => fScore[a] < fScore[b];
    const push = (v) => {
      heap.push(v);
      let i = heap.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (!less(heap[i], heap[p])) break;
        [heap[i], heap[p]] = [heap[p], heap[i]];
        i = p;
      }
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length > 0) {
        heap[0] = last;
        let i = 0;
        for (;;) {
          const l = i * 2 + 1;
          const r = l + 1;
          let m = i;
          if (l < heap.length && less(heap[l], heap[m])) m = l;
          if (r < heap.length && less(heap[r], heap[m])) m = r;
          if (m === i) break;
          [heap[i], heap[m]] = [heap[m], heap[i]];
          i = m;
        }
      }
      return top;
    };

    const closed = new Set();
    const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (heap.length > 0) {
      const cur = pop();
      if (closed.has(cur)) continue;
      closed.add(cur);
      if (cur === goalIdx) {
        const path = [];
        let c = cur;
        while (c !== -1) {
          path.push({ x: c % W, y: Math.floor(c / W) });
          c = parent[c];
        }
        path.reverse();
        return path;
      }
      const cx = cur % W;
      const cy = Math.floor(cur / W);
      const cg = gScore[cur];
      for (const [dx, dy] of DIRS) {
        const nx = cx + dx;
        const ny = cy + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const ni = this.idx(nx, ny);
        if (!this.road[ni] || closed.has(ni)) continue;
        const ng = cg + 1;
        if (stamp[ni] !== call || ng < gScore[ni]) {
          stamp[ni] = call;
          gScore[ni] = ng;
          fScore[ni] = ng + heuristic(nx, ny);
          parent[ni] = cur;
          push(ni);
        }
      }
    }
    return null;
  }
}
