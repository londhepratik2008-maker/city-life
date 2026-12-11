import { makeHelpers } from './missionTemplates.js';

/**
 * WorldActivityManager (Phase 13) — random events & world activities
 * that make free-roam unpredictable. This director owns SELECTION and
 * LIFECYCLE (cooldowns, anti-repetition, conflict rules, objective
 * running); Game supplies world-mutating services (race start, traffic
 * congestion spawns, breakdowns, special vehicles, incidents, weather)
 * through hooks, so this file stays testable with fake services.
 *
 * Selection respects: player district, time of day, progression tier,
 * current weather, nearby activity (e.g. a suitable car to break down),
 * busy/conflict state (never while a mission/race is running), per-type
 * cooldowns, and a recent-types window against repetition.
 */

export const EventType = Object.freeze({
  DELIVERY_RUSH: 'delivery_rush',
  STREET_RACE: 'street_race',
  CONGESTION: 'congestion',
  BREAKDOWN: 'breakdown',
  EMERGENCY: 'emergency',
  SPECIAL_VEHICLE: 'special_vehicle',
  DISTRICT_ACTIVITY: 'district_activity',
  TIMED_CHALLENGE: 'timed_challenge',
  STORM_CELL: 'storm_cell',
  FOG_BANK: 'fog_bank',
  ROAD_INCIDENT: 'road_incident',
});

const COOLDOWNS = {
  delivery_rush: 90, street_race: 240, congestion: 180, breakdown: 150,
  emergency: 200, special_vehicle: 420, district_activity: 200,
  timed_challenge: 180, storm_cell: 300, fog_bank: 300, road_incident: 240,
};

const reach = (spot, label, radius) => ({ kind: 'reach', x: spot.x, y: spot.y, label, ...(radius ? { radius } : {}) });

export class WorldActivityManager {
  constructor(world, hooks = {}) {
    this.world = world;
    this.hooks = hooks; // { onToast(text,dur), onReward(cash,xp,label), services }
    this.services = hooks.services || {};
    this.helpers = makeHelpers(world, hooks.rng || Math.random);
    this.rng = hooks.rng || Math.random;
    this.active = null;
    this._timer = 18; // first event comes fairly soon
    this._time = 0;
    this._cooldowns = new Map(); // type -> time when free again
    this._recentTypes = [];
    this._nextId = 1;
    this.stats = { spawned: 0, completed: 0, failed: 0, byType: {} };
  }

  _notify(text, dur = 2.4) { if (this.hooks.onToast) this.hooks.onToast(text, dur); }

  /** Eligible event types for this context (before build attempts). */
  eligibleTypes(ctx) {
    if (ctx.busy) return [];
    const out = [];
    const hour = ctx.hour ?? 12;
    const svc = this.services;
    const available = (t) => {
      const until = this._cooldowns.get(t);
      if (until != null && this._time < until) return false;
      if (this._recentTypes.slice(-3).includes(t)) return false;
      return true;
    };
    const tryAdd = (t, when, weight = 1) => { if (when && available(t)) out.push({ type: t, weight }); };

    tryAdd(EventType.DELIVERY_RUSH, (hour >= 6 && hour < 22) && !!svc.incident === false || (hour >= 6 && hour < 22));
    tryAdd(EventType.STREET_RACE, !!svc.startRace && ctx.driving, (hour >= 19 || hour < 3) ? 2.2 : 0.8);
    tryAdd(EventType.CONGESTION, !!svc.spawnCongestion && ctx.driving, (hour >= 7 && hour < 10) || (hour >= 16 && hour < 19) ? 1.8 : 1);
    tryAdd(EventType.BREAKDOWN, !!svc.breakdown);
    tryAdd(EventType.EMERGENCY, true);
    tryAdd(EventType.SPECIAL_VEHICLE, !!svc.spawnSpecial, 0.5);
    tryAdd(EventType.DISTRICT_ACTIVITY, true);
    tryAdd(EventType.TIMED_CHALLENGE, ctx.driving, 1);
    tryAdd(EventType.STORM_CELL, !!svc.setWeather && (ctx.weatherKind === 'rain' || (hour >= 17 && hour < 21)), 1);
    tryAdd(EventType.FOG_BANK, !!svc.setWeather && (hour >= 4 && hour < 10 || ctx.weatherKind === 'fog'), 1);
    tryAdd(EventType.ROAD_INCIDENT, !!svc.incident);
    return out;
  }

  _pickWeighted(list) {
    let total = 0;
    for (const e of list) total += e.weight;
    let roll = this.rng() * total;
    for (const e of list) { roll -= e.weight; if (roll <= 0) return e.type; }
    return list[list.length - 1].type;
  }

  _activate(type, data, ctx) {
    const ev = {
      id: this._nextId++,
      type,
      title: data.title,
      description: data.description,
      objectives: data.objectives || [],
      objectiveIndex: 0,
      reward: data.reward || 0,
      xp: data.xp || 15,
      timeLeft: data.timeLimit ?? null,
      duration: data.duration ?? null,
      data: data.data || {},
      _assistT: 0,
      _prevRacePhase: null,
    };
    this.active = ev;
    this.stats.spawned++;
    this.stats.byType[type] = (this.stats.byType[type] || 0) + 1;
    this._recentTypes.push(type);
    if (this._recentTypes.length > 8) this._recentTypes.shift();
    this._notify(`RANDOM EVENT — ${ev.title.toUpperCase()}`, 2.8);
    return ev;
  }

  _cleanup(ev, completed) {
    const svc = this.services;
    try {
      if (ev.type === EventType.CONGESTION && svc.releaseCongestion) svc.releaseCongestion(ev.data.cars || []);
      if (ev.type === EventType.BREAKDOWN && ev.data.vehicle) {
        if (completed && svc.fixBreakdown) svc.fixBreakdown(ev.data.vehicle);
        else if (svc.releaseBreakdown) svc.releaseBreakdown(ev.data.vehicle);
      }
      if (ev.type === EventType.SPECIAL_VEHICLE && svc.despawnSpecial) svc.despawnSpecial(ev.data.vehicle);
      if ((ev.type === EventType.STORM_CELL || ev.type === EventType.FOG_BANK) && svc.setWeather) svc.setWeather('clear', 0);
    } catch { /* cleanup is best-effort; never break the loop */ }
  }

  _complete(ev) {
    this._cleanup(ev, true);
    this.stats.completed++;
    if (this.hooks.onReward) this.hooks.onReward(ev.reward, ev.xp, ev.title);
    this._notify(`${ev.title.toUpperCase()} DONE +$${ev.reward}`, 2.6);
    this._cooldowns.set(ev.type, this._time + (COOLDOWNS[ev.type] || 120));
    this.active = null;
    this._timer = 26 + this.rng() * 34;
  }

  _fail(ev, reason) {
    this._cleanup(ev, false);
    this.stats.failed++;
    this._notify(`${ev.title.toUpperCase()} ENDED — ${reason.toUpperCase()}`, 2.2);
    this._cooldowns.set(ev.type, this._time + (COOLDOWNS[ev.type] || 120) * 0.6);
    this.active = null;
    this._timer = 20 + this.rng() * 25;
  }

  async _build(type, ctx) {
    const h = this.helpers;
    const p = ctx.player;
    const svc = this.services;
    switch (type) {
      case EventType.DELIVERY_RUSH: {
        const pickup = h.roadSpotInRing(p.x, p.y, 400, 1100);
        const dropoff = pickup && h.roadSpotInRing(pickup.x, pickup.y, 1200, 3000);
        if (!pickup || !dropoff) return null;
        const dist = Math.hypot(dropoff.x - pickup.x, dropoff.y - pickup.y);
        return {
          title: 'Rush Delivery', description: 'A caller needs a rush package moved — now.',
          objectives: [reach(pickup, 'Collect the rush package'), reach(dropoff, 'Deliver it fast')],
          reward: Math.round((200 + dist * 0.1) / 5) * 5, xp: 25,
          timeLimit: Math.round(dist / 130 * 1.7 + 40),
        };
      }
      case EventType.STREET_RACE: {
        const res = svc.startRace ? await svc.startRace(p) : null;
        if (!res || !res.ok) return null;
        return {
          title: 'Street Race', description: 'Someone wants to race. Finish the lap!',
          objectives: [{ kind: 'race', label: 'Finish the race' }],
          reward: 300, xp: 30, timeLimit: null, data: {},
        };
      }
      case EventType.CONGESTION: {
        const res = svc.spawnCongestion ? svc.spawnCongestion(p) : null;
        if (!res || !res.cars?.length) return null;
        return {
          title: 'Traffic Jam', description: 'Gridlock ahead — push through to the far side.',
          objectives: [reach(res.farPoint, 'Get through the jam')],
          reward: 150, xp: 15, timeLimit: 75, data: { cars: res.cars },
        };
      }
      case EventType.BREAKDOWN: {
        const res = svc.breakdown ? svc.breakdown(p) : null;
        if (!res || !res.vehicle) return null;
        const v = res.vehicle;
        return {
          title: 'Breakdown Assist', description: 'A driver is stranded — help push-start them.',
          objectives: [{ kind: 'assist', x: v.x, y: v.y, label: 'Stay with the stranded car', duration: 3 }],
          reward: 120, xp: 20, timeLimit: 90, data: { vehicle: v },
        };
      }
      case EventType.EMERGENCY: {
        const dest = (ctx.districtKey === 'industrial' || ctx.districtKey === 'docks')
          ? (h.nearestLocation('hospital', p.x, p.y) || this.world.policeStations?.[0])
          : (this.world.policeStations?.[0] || h.nearestLocation('hospital', p.x, p.y));
        if (!dest) return null;
        const dx = dest.x ?? dest.entrance?.x;
        const dy = dest.y ?? dest.entrance?.y;
        if (!Number.isFinite(dx)) return null;
        const dist = Math.hypot(dx - p.x, dy - p.y);
        return {
          title: 'Emergency Callout', description: 'Respond to the emergency staging point.',
          objectives: [reach({ x: dx, y: dy }, 'Reach the staging point')],
          reward: 220, xp: 25, timeLimit: Math.max(45, Math.round(dist / 150 * 1.5)),
        };
      }
      case EventType.SPECIAL_VEHICLE: {
        const res = svc.spawnSpecial ? svc.spawnSpecial(p) : null;
        if (!res || !res.vehicle) return null;
        const v = res.vehicle;
        return {
          title: 'Rare Sighting', description: 'A rare machine just appeared nearby — go see it!',
          objectives: [reach({ x: v.x, y: v.y }, 'Spot the rare vehicle')],
          reward: 150, xp: 20, timeLimit: 180, data: { vehicle: v },
        };
      }
      case EventType.DISTRICT_ACTIVITY: {
        // Beach: hop 3 shoreline points. Elsewhere: 2 landmarks in-district.
        if (ctx.districtKey === 'beach' || ctx.districtKey === 'waterfront') {
          const pts = [];
          const baseTx = Math.floor(p.x / h.ts);
          for (const off of [-14, 0, 14]) {
            const tx = Math.max(2, Math.min(this.world.width - 3, baseTx + off));
            const ty = this.world.shoreline?.[tx];
            if (ty) pts.push({ x: (tx + 0.5) * h.ts, y: (ty - 1.5) * h.ts });
          }
          if (!pts.length) return null;
          return {
            title: 'Beach Marker Run', description: 'Hit the three shoreline markers.',
            objectives: pts.map((pt, i) => reach(pt, `Marker ${i + 1}`)),
            reward: 180, xp: 20, timeLimit: 150,
          };
        }
        const lms = h.landmarks().filter((pt) => {
          const loc = this.world.locationAtPixel(pt.x, pt.y);
          return loc && loc.key === ctx.districtKey;
        });
        if (lms.length < 2) return null;
        const pick = lms.sort((a, b) => Math.hypot(a.x - p.x, a.y - p.y) - Math.hypot(b.x - p.x, b.y - p.y)).slice(0, 2);
        return {
          title: 'District Circuit', description: `Working ${ctx.districtKey} — hit both stops.`,
          objectives: pick.map((pt) => reach(pt, `Visit ${pt.label}`)),
          reward: 170, xp: 20, timeLimit: 180,
        };
      }
      case EventType.TIMED_CHALLENGE: {
        const pts = [];
        let from = { x: p.x, y: p.y };
        for (let i = 0; i < 3; i++) {
          const spot = h.roadSpotInRing(from.x, from.y, 500, 1100);
          if (!spot) return null;
          pts.push(spot);
          from = spot;
        }
        const dist = pts.reduce((s, pt, i) => s + Math.hypot(pt.x - (i ? pts[i - 1].x : p.x), pt.y - (i ? pts[i - 1].y : p.y)), 0);
        return {
          title: 'Timed Challenge', description: 'Three checkpoints, tight clock.',
          objectives: pts.map((pt, i) => reach(pt, `Checkpoint ${i + 1}`)),
          reward: 240, xp: 25, timeLimit: Math.round(dist / 170 * 1.3 + 15),
        };
      }
      case EventType.STORM_CELL: {
        if (svc.setWeather) svc.setWeather('storm', 0.9);
        const shelter = h.nearestLocation('garage', p.x, p.y);
        if (!shelter) return null;
        return {
          title: 'Storm Cell', description: 'Storm rolling in — get to a garage and sit it out.',
          objectives: [reach(shelter.entrance, `Shelter at ${shelter.name}`)],
          reward: 130, xp: 15, timeLimit: 120,
        };
      }
      case EventType.FOG_BANK: {
        if (svc.setWeather) svc.setWeather('fog', 0.9);
        const spot = h.roadSpotInRing(p.x, p.y, 700, 1500);
        if (!spot) return null;
        return {
          title: 'Fog Bank', description: 'Visibility gone — feel your way to the drop point.',
          objectives: [reach(spot, 'Reach the fog drop point')],
          reward: 160, xp: 15, timeLimit: 150,
        };
      }
      case EventType.ROAD_INCIDENT: {
        const res = svc.incident ? svc.incident(p) : null;
        if (!res) return null;
        return {
          title: 'Road Incident', description: 'Wreck ahead — navigate around it to the marker.',
          objectives: [reach(res, 'Get past the incident')],
          reward: 140, xp: 15, timeLimit: 120,
        };
      }
      default:
        return null;
    }
  }

  /** Try to spawn an event now. Returns the event or null. */
  async trySpawn(ctx) {
    if (this.active || ctx.busy) return null;
    const eligible = this.eligibleTypes(ctx);
    if (!eligible.length) return null;
    const type = this._pickWeighted(eligible);
    let data = null;
    try { data = await this._build(type, ctx); } catch { data = null; }
    if (!data) {
      this._cooldowns.set(type, this._time + 25);
      this._timer = 8;
      return null;
    }
    return this._activate(type, data, ctx);
  }

  /** Force a specific event type (debug/tests). Returns event or null. */
  async forceType(type, ctx) {
    if (this.active) return null;
    let data = null;
    try { data = await this._build(type, ctx); } catch { data = null; }
    if (!data) return null;
    this._cooldowns.delete(type);
    return this._activate(type, data, ctx);
  }

  update(dt, ctx) {
    this._time += dt;
    const ev = this.active;
    if (!ev) {
      if (!ctx.busy) {
        this._timer -= dt;
        if (this._timer <= 0) {
          // Fire-and-forget async build; failures reschedule via trySpawn.
          this.trySpawn(ctx).then((started) => { if (!started) this._timer = Math.max(this._timer, 8); });
        }
      }
      return;
    }

    if (ev.timeLeft != null) {
      ev.timeLeft -= dt;
      if (ev.timeLeft <= 0) { this._fail(ev, 'time expired'); return; }
    }

    const obj = ev.objectives[ev.objectiveIndex];
    if (!obj) { this._complete(ev); return; }

    if (obj.kind === 'race') {
      const phase = ctx.racePhase || 'idle';
      if (phase === 'finished' && ev._prevRacePhase && ev._prevRacePhase !== 'finished') { this._complete(ev); return; }
      if (phase === 'idle' && (ev._prevRacePhase === 'racing' || ev._prevRacePhase === 'countdown')) { this._fail(ev, 'race abandoned'); return; }
      if (phase !== 'idle') ev._prevRacePhase = phase;
      return;
    }

    if (obj.kind === 'assist') {
      const d = Math.hypot(ctx.player.x - obj.x, ctx.player.y - obj.y);
      if (d < 70) ev._assistT += dt;
      else ev._assistT = Math.max(0, ev._assistT - dt * 0.5);
      if (ev._assistT >= (obj.duration || 3)) {
        ev.objectiveIndex++;
        if (ev.objectiveIndex >= ev.objectives.length) this._complete(ev);
      }
      return;
    }

    // reach
    const radius = obj.radius || 52;
    if (Math.hypot(ctx.player.x - obj.x, ctx.player.y - obj.y) < radius) {
      ev.objectiveIndex++;
      if (ev.objectiveIndex >= ev.objectives.length) this._complete(ev);
      else this._notify(`CONTINUE — ${ev.objectives[ev.objectiveIndex].label || 'next'}`, 1.8);
    }
  }

  getMarker() {
    const ev = this.active;
    if (!ev) return null;
    const obj = ev.objectives[ev.objectiveIndex];
    if (!obj) return null;
    if (obj.kind === 'reach' || obj.kind === 'assist') return { x: obj.x, y: obj.y, phase: 'checkpoint' };
    return null; // race delegate markers come from RaceManager
  }

  getState() {
    if (!this.active) return null;
    const ev = this.active;
    const obj = ev.objectives[ev.objectiveIndex];
    return {
      id: ev.id, type: ev.type, title: ev.title,
      description: ev.description,
      phase: obj ? (obj.label || obj.kind) : 'complete',
      timeLeft: ev.timeLeft, reward: ev.reward,
    };
  }

  serialize() {
    return { recentTypes: [...this._recentTypes], stats: { ...this.stats } };
  }

  load(data) {
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.recentTypes)) this._recentTypes = [...data.recentTypes];
    if (data.stats) {
      this.stats.spawned = data.stats.spawned || 0;
      this.stats.completed = data.stats.completed || 0;
      this.stats.failed = data.stats.failed || 0;
      this.stats.byType = { ...(data.stats.byType || {}) };
    }
  }
}
