/**
 * RailManager (Classic Expansion) — scheduled surface trains on the
 * double-track corridor laid by world/railway.js.
 *
 * Two trains: eastbound on the north track, westbound on the south.
 * Each decelerates into every station, dwells while boarding is open,
 * then runs to the map edge and wraps with a headway gap. Trains are
 * pure schedule logic — the renderer draws them from game state.
 */

export const TRAIN_CAR_W = 180; // px per sprited car incl. gap
export const TRAIN_CARS = 4;

export class RailManager {
  constructor(world) {
    this.world = world;
    this.rail = world.rail;
    this.stations = (world.rail && world.rail.stations) || [];
    this.trains = [];
    if (this.rail) {
      this.trains.push(this._makeTrain(1, this.rail.eastY, -500, 0));
      this.trains.push(this._makeTrain(-1, this.rail.westY, world.pixelWidth + 500, this.stations.length - 1));
    }
  }

  _makeTrain(dir, y, x, nextStop) {
    return {
      dir, y, x, // x = head (front) position in px
      speed: 0,
      cruise: dir > 0 ? 150 : 138,
      nextStop,
      dwellT: 0,
      atStation: -1,
      state: 'run',
    };
  }

  lengthPx() { return TRAIN_CARS * TRAIN_CAR_W; }

  /** Centre of the whole train (boarding reference point). */
  centreOf(train) { return train.x - train.dir * (this.lengthPx() / 2); }

  /** Head x that centres the train on a station. */
  _headForStop(train, station) {
    return station.x + train.dir * (this.lengthPx() / 2);
  }

  dwellingAt(stationIdx) {
    return this.trains.find((t) => t.state === 'dwell' && t.atStation === stationIdx) || null;
  }

  /** Any train near (approaching or dwelling at) a station — for the panel. */
  nearStation(station, radius = 320) {
    for (const t of this.trains) {
      if (Math.abs(this.centreOf(t) - station.x) < radius) return t;
    }
    return null;
  }

  update(dt) {
    if (!this.rail) return;
    const W = this.world.pixelWidth;
    for (const t of this.trains) {
      if (t.state === 'dwell') {
        t.speed = 0;
        t.dwellT -= dt;
        if (t.dwellT <= 0) {
          t.state = 'run';
          t.atStation = -1;
          t.nextStop += t.dir;
        }
        continue;
      }
      // Decelerate into the next station.
      const stop = this.stations[t.nextStop];
      let targetSpeed = t.cruise;
      if (stop) {
        const headTarget = this._headForStop(t, stop);
        const dist = Math.abs(headTarget - t.x);
        if (dist < 700) targetSpeed = Math.max(16, Math.min(t.cruise, dist * 0.45));
        if (dist < 5) {
          t.x = headTarget;
          t.state = 'dwell';
          t.atStation = t.nextStop;
          t.dwellT = 5;
          t.speed = 0;
          continue;
        }
      }
      t.speed += Math.max(-160 * dt, Math.min(70 * dt, targetSpeed - t.speed));
      t.x += t.dir * t.speed * dt;
      // Wrap at the map edge with a headway gap (train fully off-map first).
      if (t.dir > 0 && t.x - this.lengthPx() > W) { t.x = -this.lengthPx() - 100; t.nextStop = 0; }
      if (t.dir < 0 && t.x + this.lengthPx() < 0) { t.x = W + this.lengthPx() + 100; t.nextStop = this.stations.length - 1; }
    }
  }
}
