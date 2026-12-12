import { DynamicMissionGenerator } from './missionGenerator.js';
import { makeHelpers } from './missionTemplates.js';
import { STORY_CHAPTERS } from './storyMissions.js';

/**
 * MissionSystem (Phase 9) — modular mission framework orchestrator.
 *
 * Layers:
 *  - Legacy delivery (MissionManager) and time-trial RaceManager remain
 *    the engines for their categories; this system delegates to them and
 *    mirrors their state instead of duplicating their logic.
 *  - Generated missions (DynamicMissionGenerator over structured
 *    templates) run through the objective runner below.
 *  - Story chapters run in sequence first; random "event" missions are
 *    forced through the generator on a slow timer while idle.
 *
 * HUD contract is unchanged: getState() -> {id,type,phase,description,
 * timeLeft,timeLimit,reward}|null, getMarker() -> {x,y,phase}|null.
 * Rewards flow through Economy; notifications through onNotify.
 */
export class MissionSystem {
  constructor(world, economy, { legacy = null, raceManager = null, roadGraph = null, onNotify = null, onMissionEvent = null, rng = Math.random, apiProvider = null, passengerService = null } = {}) {
    // Classic Expansion: {spawn(x,y)->ped, board(ped, vehicle), drop(ped,x,y), remove(ped)}
    this.passengerService = passengerService;
    this.world = world;
    this.economy = economy;
    this.legacy = legacy;
    this.race = raceManager;
    this.onNotify = onNotify;
    this.onMissionEvent = onMissionEvent;
    this.generator = new DynamicMissionGenerator(world, { rng, provider: apiProvider });
    this.helpers = this.generator.helpers;
    this.active = null;
    this.storyChapter = 0;
    this.storyDone = false;
    this.stats = { offered: 0, completed: 0, failed: 0, earned: 0, byCategory: {}, storyCompleted: 0 };
    this._nextId = 1;
    this._idleT = 3;
    this._eventT = 45 + rng() * 30;
    this._time = 0;
    this._prevRacePhase = 'idle';
    this._legacyCompletedSeen = legacy ? (legacy.stats?.completed || 0) : 0;
    this._legacyFailedSeen = legacy ? (legacy.stats?.failed || 0) : 0;
  }

  _notify(text, duration = 2.2) { if (this.onNotify) this.onNotify(text, duration); }

  get progressionTier() { return Math.floor(this.stats.completed / 3); }

  _ctx(player, ctx) {
    const loc = this.world.locationAtPixel ? this.world.locationAtPixel(player.x, player.y) : null;
    return {
      player: { x: player.x, y: player.y },
      driving: ctx.driving !== false,
      ownedCount: ctx.ownedCount || 0,
      vehicle: ctx.possessedVehicle || ctx.vehicle || null,
      hour: ctx.hour ?? 12,
      wantedLevel: ctx.wantedLevel || 0,
      districtKey: loc ? loc.key : 'edge',
      progressionTier: this.progressionTier,
      completedByCategory: this.stats.byCategory,
      simTime: this._time,
    };
  }

  _activate(draft, player, ctx, source) {
    const mission = {
      id: this._nextId++,
      source,
      templateId: draft.templateId || 'custom',
      category: draft.category || 'event',
      title: draft.title || 'Mission',
      delegate: draft.delegate || null,
      objectives: draft.objectives || [],
      objectiveIndex: 0,
      reward: draft.reward || 0,
      timeLimit: draft.timeLimit ?? null,
      timeLeft: draft.timeLimit ?? null,
      districtKey: draft.districtKey || null,
      difficulty: draft.difficulty || 1,
      par: !!draft.par,
      description: draft.description || draft.title || 'Mission',
    };
    this.active = mission;
    this.stats.offered++;

    if (mission.delegate === 'legacyDelivery') {
      // Existing delivery engine owns the actual mission/reward.
      mission._legacyEarnedSeen = this.legacy ? (this.legacy.stats?.earned || 0) : 0;
      this._legacyCompletedSeen = this.legacy ? (this.legacy.stats?.completed || 0) : 0;
      this._legacyFailedSeen = this.legacy ? (this.legacy.stats?.failed || 0) : 0;
      if (this.legacy) this.legacy.offerNow ? this.legacy.offerNow(player) : this.legacy._startMission(player);
      mission.description = 'Delivery run — follow the marker';
    } else if (mission.delegate === 'race') {
      const ok = this.race && this.race.start(player);
      if (!ok) {
        this._notify('NO RACE ROUTE FOUND HERE', 2);
        this.active = null;
        this._idleT = 3;
        return null;
      }
      mission.description = mission.par ? 'Time trial — beat the par time' : 'Race — finish the lap';
      this._prevRacePhase = this.race.phase;
    }
    // Classic Expansion: taxi fares get an embodied waiting passenger.
    if (mission.category === 'taxi' && this.passengerService && mission.objectives.length >= 2) {
      try { mission._passengerPed = this.passengerService.spawn(mission.objectives[0].x, mission.objectives[0].y); } catch { mission._passengerPed = null; }
      mission._passengerBoarded = false;
    }
    this._notify(mission.source === 'story' ? `STORY: ${mission.title.toUpperCase()}` : `NEW MISSION — ${mission.title.toUpperCase()}`, 2.6);
    return mission;
  }

  /** Release a taxi passenger (drop at x,y, or remove entirely on failure). */
  _clearPassenger(mission, x, y) {
    const ped = mission && mission._passengerPed;
    if (!ped || !this.passengerService) return;
    mission._passengerPed = null;
    mission._passengerBoarded = false;
    try {
      if (x == null) this.passengerService.remove(ped);
      else this.passengerService.drop(ped, x, y);
    } catch { /* passenger cleanup must never break mission flow */ }
  }

  /** Try to start the next mission (story first, then events, then generated). */
  tryStartNext(player, ctx) {
    const full = this._ctx(player, ctx);
    // 1) Story chapters, in sequence.
    if (!this.storyDone && this.storyChapter < STORY_CHAPTERS.length) {
      const ch = STORY_CHAPTERS[this.storyChapter];
      let draft = null;
      try { draft = ch.build(full, this.helpers, this.generator.rng); } catch { draft = null; }
      if (draft) {
        return this._activate({
          ...draft, templateId: `story_${ch.id}`, category: 'story',
          title: ch.title, description: ch.description, reward: ch.reward, timeLimit: ch.timeLimit,
        }, player, full, 'story');
      }
      // Chapter cannot build here (no locations/districts reachable):
      // fall through to generated missions rather than stalling forever.
    }
    // 2) Random world event when its timer has elapsed.
    if (this._eventT <= 0) {
      this._eventT = 60 + this.generator.rng() * 60;
      const ev = this.generator.generate(full, { forceCategory: 'event' });
      if (ev) return this._activate(ev, player, full, 'event');
    }
    // 3) Dynamic generation.
    const gen = this.generator.generate(full);
    if (gen) return this._activate(gen, player, full, 'generated');
    return null;
  }

  _complete(mission, rewardOverride = null) {
    const lastObj = mission.objectives[mission.objectives.length - 1];
    if (mission._passengerPed) this._clearPassenger(mission, lastObj ? lastObj.x : this._lastPlayer?.x, lastObj ? lastObj.y : this._lastPlayer?.y);
    const reward = rewardOverride != null ? rewardOverride : mission.reward;
    if (mission.delegate !== 'legacyDelivery') {
      this.economy.earn(reward, `mission:${mission.category}`);
      this.stats.earned += reward;
    }
    this.stats.completed++;
    this.stats.byCategory[mission.category] = (this.stats.byCategory[mission.category] || 0) + 1;
    if (mission.source === 'story') {
      this.stats.storyCompleted++;
      this.storyChapter++;
      if (this.storyChapter >= STORY_CHAPTERS.length) this.storyDone = true;
    }
    if (this.onMissionEvent) this.onMissionEvent('complete', mission);
    this._notify(mission.source === 'story'
      ? `STORY COMPLETE: ${mission.title.toUpperCase()} +$${reward.toLocaleString('en-US')}`
      : `${mission.title.toUpperCase()} COMPLETE +$${reward.toLocaleString('en-US')}`, 2.8);
    this.active = null;
    this._idleT = 4;
  }

  _fail(mission, reason = 'failed') {
    if (mission._passengerPed) this._clearPassenger(mission); // remove from world
    this.stats.failed++;
    if (this.onMissionEvent) this.onMissionEvent('fail', mission);
    this._notify(`${mission.title.toUpperCase()} FAILED — ${reason.toUpperCase()}`, 2.4);
    this.active = null;
    this._idleT = 4;
  }

  update(dt, player, ctx = {}) {
    this._rememberPlayer(player);
    this._time += dt;
    this._eventT -= dt;
    const full = this._ctx(player, ctx);

    // Legacy delivery is driven ONLY by delegation (generator category
    // 'delivery'): auto-running it here starved story chapters and
    // double-offered missions, since both systems auto-start when idle.
    if (this.legacy && this.active && this.active.delegate !== 'legacyDelivery') {
      this.legacy._idleTimer = Math.max(this.legacy._idleTimer || 0, 1);
    }

    const m = this.active;
    if (!m) {
      this._idleT -= dt;
      if (this._idleT <= 0) {
        if (!this.tryStartNext(player, full)) this._idleT = 5;
      }
      return;
    }

    // Delegated delivery completion/failure mirrors legacy stats.
    if (m.delegate === 'legacyDelivery') {
      if (this.legacy) this.legacy.update(dt, player); // engine must tick to progress
      const done = this.legacy ? (this.legacy.stats?.completed || 0) : 0;
      const failed = this.legacy ? (this.legacy.stats?.failed || 0) : 0;
      if (done > this._legacyCompletedSeen) {
        this._legacyCompletedSeen = done;
        const earned = this.legacy ? ((this.legacy.stats?.earned || 0) - (m._legacyEarnedSeen || 0)) : m.reward;
        this._complete(m, earned);
        return;
      }
      if (failed > this._legacyFailedSeen) { this._legacyFailedSeen = failed; this._fail(m, 'delivery failed'); return; }
      if (!this.legacy?.mission) { // legacy mission vanished without stat change (manual clear)
        this.active = null; this._idleT = 2;
      }
      return;
    }

    // Delegated race/time-trial completion mirrors RaceManager phases.
    if (m.delegate === 'race') {
      const phase = this.race ? this.race.phase : 'idle';
      if (phase === 'finished' && this._prevRacePhase !== 'finished') {
        let reward = m.reward;
        if (m.par && this.race) {
          const parMs = this._parMs(m);
          const beat = this.race.finalTimeMs != null && this.race.finalTimeMs <= parMs;
          reward = Math.round(m.reward * (beat ? 1.5 : 0.6) / 5) * 5;
        }
        this._prevRacePhase = phase;
        this._complete(m, reward);
        return;
      }
      if (phase === 'idle' && (this._prevRacePhase === 'racing' || this._prevRacePhase === 'countdown')) {
        this._prevRacePhase = phase;
        this._fail(m, 'race abandoned');
        return;
      }
      this._prevRacePhase = phase;
      return;
    }

    // Timer.
    if (m.timeLeft != null) {
      m.timeLeft -= dt;
      if (m.timeLeft <= 0) { this._fail(m, 'time expired'); return; }
    }

    // Objective runner (sequential).
    const obj = m.objectives[m.objectiveIndex];
    if (!obj) { this._complete(m); return; }
    let done = false;
    if (obj.kind === 'reach') {
      const mustDrive = m.category === 'taxi' || m.category === 'collection';
      if (!mustDrive || full.driving) {
        const radius = obj.radius || 46;
        done = Math.hypot(player.x - obj.x, player.y - obj.y) < radius;
      }
    } else if (obj.kind === 'fuel') {
      done = (player.fuel ?? 100) >= (obj.minFuel || 90);
    } else if (obj.kind === 'ownVehicle') {
      done = (full.ownedCount || 0) > (obj.baseline || 0);
    } else if (obj.kind === 'district') {
      const loc = this.world.locationAtPixel ? this.world.locationAtPixel(player.x, player.y) : null;
      done = !!loc && loc.key === obj.district;
    }
    if (done) {
      // Classic Expansion taxi passenger: board at pickup, drop at dropoff.
      if (m.category === 'taxi' && this.passengerService && m._passengerPed) {
        if (m.objectiveIndex === 0 && !m._passengerBoarded) {
          m._passengerBoarded = true;
          try { this.passengerService.board(m._passengerPed, full.vehicle || player); } catch { /* visual only */ }
          this._notify('PASSENGER ABOARD — DRIVE CAREFULLY!', 1.8);
        } else if (m.objectiveIndex >= m.objectives.length - 1 && m._passengerBoarded) {
          this._clearPassenger(m, obj.x, obj.y);
        }
      }
      m.objectiveIndex++;
      if (m.objectiveIndex >= m.objectives.length) this._complete(m);
      else this._notify(`CONTINUE — ${m.objectives[m.objectiveIndex].label || 'next objective'}`, 1.8);
    }
  }

  _parMs(mission) {
    // Par from the race circuit the manager built: checkpoints are spaced
    // ~650px apart; par assumes ~170px/s average with a small cushion.
    const n = this.race && this.race.checkpoints ? this.race.checkpoints.length : 8;
    return Math.round((n * 650) / 170 * 1000 * 1.05);
  }

  getMarker() {
    const m = this.active;
    if (!m) return this.legacy ? this.legacy.getMarker() : null;
    if (m.delegate === 'legacyDelivery') return this.legacy ? this.legacy.getMarker() : null;
    if (m.delegate === 'race') return this.race ? this.race.getMarker() : null;
    const obj = m.objectives[m.objectiveIndex];
    if (!obj) return null;
    if (obj.kind === 'reach') return { x: obj.x, y: obj.y, phase: m.category === 'story' ? 'checkpoint' : 'pickup' };
    if (obj.kind === 'fuel') {
      const g = this.helpers.nearestLocation('gas', this._lastPlayer?.x || 0, this._lastPlayer?.y || 0);
      return g ? { x: g.entrance.x, y: g.entrance.y, phase: 'checkpoint' } : null;
    }
    if (obj.kind === 'ownVehicle') {
      const d = this.helpers.nearestLocation('dealership', this._lastPlayer?.x || 0, this._lastPlayer?.y || 0);
      return d ? { x: d.entrance.x, y: d.entrance.y, phase: 'checkpoint' } : null;
    }
    return null;
  }

  getState() {
    const m = this.active;
    if (!m) return this.legacy ? this.legacy.getState() : null;
    if (m.delegate === 'legacyDelivery' && this.legacy?.mission) {
      const s = this.legacy.getState();
      return { ...s, type: 'delivery' };
    }
    const obj = m.objectives[m.objectiveIndex];
    return {
      id: m.id,
      type: m.category,
      phase: obj ? (obj.label || obj.kind) : 'complete',
      description: m.description,
      timeLeft: m.timeLeft,
      timeLimit: m.timeLimit,
      reward: m.reward,
    };
  }

  /** Remember last player pos for fuel/vehicle markers (set in update). */
  _rememberPlayer(player) { this._lastPlayer = { x: player.x, y: player.y }; }

  serialize() {
    return {
      storyChapter: this.storyChapter,
      storyDone: this.storyDone,
      stats: {
        completed: this.stats.completed,
        failed: this.stats.failed,
        earned: this.stats.earned,
        byCategory: { ...this.stats.byCategory },
        storyCompleted: this.stats.storyCompleted,
      },
      recentTemplates: this.generator.history.slice(-8),
    };
  }

  load(data) {
    if (!data || typeof data !== 'object') return;
    if (Number.isFinite(data.storyChapter)) this.storyChapter = Math.max(0, Math.floor(data.storyChapter));
    this.storyDone = !!data.storyDone || this.storyChapter >= STORY_CHAPTERS.length;
    if (data.stats) {
      this.stats.completed = data.stats.completed || 0;
      this.stats.failed = data.stats.failed || 0;
      this.stats.earned = data.stats.earned || 0;
      this.stats.byCategory = { ...(data.stats.byCategory || {}) };
      this.stats.storyCompleted = data.stats.storyCompleted || 0;
    }
    if (Array.isArray(data.recentTemplates)) this.generator.history = [...data.recentTemplates];
    this._legacyCompletedSeen = this.legacy ? (this.legacy.stats?.completed || 0) : 0;
    this._legacyFailedSeen = this.legacy ? (this.legacy.stats?.failed || 0) : 0;
  }
}
