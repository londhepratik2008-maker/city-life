/**
 * TrafficQueueManager — per-approach queues at signalized intersections.
 *
 * Each frame the simulation rebuilds queues from approach geometry:
 * vehicles approaching the same controller from the same direction,
 * sorted by distance to the stop line. The queue leader (position 0) is
 * the only vehicle allowed to cross the stop line on green; followers
 * discharge through the car-following model, producing a natural
 * start-up wave. Queue membership also tells the recovery system which
 * stops are legitimate.
 */
export class TrafficQueueManager {
  constructor(lights, intersections) {
    this.lights = lights;
    this.intersections = intersections;
    this._info = new Map(); // vehicle -> {controller, heading, position, distToLine, rect}
    this._queues = new Map(); // "controllerIndex:heading" -> [vehicle...]
    this.maxQueueSeen = 0;
  }

  update(vehicles) {
    this._info.clear();
    this._queues.clear();
    if (!this.lights) return;
    for (const v of vehicles) {
      const approach = this.intersections.approachInfo(v, 420);
      if (!approach || !approach.controller || approach.inside) continue;
      const key = `${approach.controller.index}:${v.headingIndex}`;
      let q = this._queues.get(key);
      if (!q) {
        q = [];
        this._queues.set(key, q);
      }
      q.push({ vehicle: v, dist: approach.distToLine, controller: approach.controller, rect: approach.rect });
    }
    for (const q of this._queues.values()) {
      q.sort((a, b) => a.dist - b.dist);
      if (q.length > this.maxQueueSeen) this.maxQueueSeen = q.length;
      q.forEach((entry, position) => {
        this._info.set(entry.vehicle, {
          controller: entry.controller,
          heading: entry.vehicle.headingIndex,
          position,
          distToLine: entry.dist,
          rect: entry.rect,
          length: q.length,
        });
      });
    }
  }

  infoFor(vehicle) {
    return this._info.get(vehicle) || null;
  }

  isLeader(vehicle) {
    const info = this._info.get(vehicle);
    return !!info && info.position === 0;
  }

  queueLength(controller, heading) {
    const q = this._queues.get(`${controller.index}:${heading}`);
    return q ? q.length : 0;
  }

  debug() {
    let totalQueued = 0;
    let longest = 0;
    for (const q of this._queues.values()) {
      totalQueued += q.length;
      longest = Math.max(longest, q.length);
    }
    return { queues: this._queues.size, totalQueued, longest, maxSeen: this.maxQueueSeen };
  }
}
