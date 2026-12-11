import { CONFIG } from './core/config.js';
import { clamp, lerp } from './core/math.js';
import { createWorld } from './world/world.js';
import { Renderer } from './rendering/renderer.js';
import { Camera } from './rendering/camera.js';
import { InputManager } from './input/inputManager.js';
import { PlayerCar } from './player/playerCar.js';
import { EffectsManager } from './effects/effectsManager.js';
import { HUD } from './ui/hud.js';
import { TrafficManager } from './traffic/trafficManager.js';
import { AirTrafficManager } from './traffic/airTrafficManager.js';
import { VehiclePopulationManager } from './traffic/VehiclePopulationManager.js';
import { Economy } from './gameplay/economy.js';
import { WantedSystem } from './gameplay/wantedSystem.js';
import { PoliceManager } from './gameplay/policeManager.js';
import { WantedResponseManager } from './police/WantedResponseManager.js';
import { ResponseDirector } from './police/ResponseDirector.js';
import { buildDashboard } from './traffic/PopulationDashboard.js';
import { PedestrianManager } from './traffic/PedestrianManager.js';
import { IncidentManager } from './traffic/IncidentManager.js';
import { stopLinePoint } from './traffic/LaneFollowing.js';
import { MissionManager } from './gameplay/missionManager.js';
import { RaceManager } from './gameplay/raceManager.js';
import { loadSave, storeSave } from './gameplay/saveData.js';
import { EngineAudio } from './audio/engineAudio.js';

/**
 * Owns the simulation: world, player, camera, renderer, input and HUD.
 * Phase 1 only needs a single update/render pass per animation frame.
 */
export class Game {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.assets = assets;

    this.world = createWorld({ width: CONFIG.world.width, height: CONFIG.world.height });
    this.input = new InputManager();
    this.player = new PlayerCar(this.world);
    this.camera = new Camera(this.world, 1, 1);
    this.effects = new EffectsManager(this.world);
    // Centralized vehicle population registry shared by civilian traffic,
    // police and aircraft (separate counters, protected pursuit vehicles).
    this.population = new VehiclePopulationManager();
    this.pedestrians = new PedestrianManager(this.world, { max: 56 }); // buffed from 42 after Phase 6.1 perf headroom
    this.incidents = new IncidentManager(this.world, this.population);
    this.playerDamage = 0; // 0..100, smoke only (never disables the player)
    this.traffic = new TrafficManager(this.world, this.assets, { population: this.population });
    this.traffic.incidentVehicles = this.incidents.vehicles;
    this.air = new AirTrafficManager(this.world, { population: this.population });
    this.renderer = new Renderer(canvas, this.world, assets);
    this.hud = new HUD(this.world);

    // Phase 4: economy, wanted system, police pursuits, delivery missions.
    this.economy = new Economy(CONFIG.economy.startingCash);
    this.wanted = new WantedSystem();
    this.wanted.onLevelChanged = (level, prev) => {
      if (level > prev) this.hud.showToast(`WANTED LEVEL ${'★'.repeat(level)}`, 2);
      else if (level === 0) this.hud.showToast('WANTED CLEARED', 2);
    };
    this.police = new PoliceManager(this.world, assets, this.population);
    // Phase 4: event-driven wanted façade + dynamic response director
    // (budgets/eligibility gate police spawns; military + helis spawned here).
    this.wantedResponse = new WantedResponseManager(this.wanted);
    this.responseDirector = new ResponseDirector(this.world, {
      wantedResponse: this.wantedResponse,
      policeManager: this.police,
      population: this.population,
    });
    this.missions = new MissionManager(this.world, this.economy, {
      roadGraph: this.police.graph,
      onNotify: (text, duration) => this.hud.showToast(text, duration),
      onMissionEvent: (kind, mission) => this.wantedResponse.missionEvent(kind, mission),
    });

    // Phase 5: time-trial racing, engine audio, main menu / pause.
    this._saveData = loadSave();
    this.race = new RaceManager(this.world, {
      roadGraph: this.police.graph,
      onNotify: (text, duration) => this.hud.showToast(text, duration),
    });
    this.audio = new EngineAudio();
    this.audio.setMuted(!!this._saveData.muted);
    this.started = false; // main menu shown until START ENGINE
    this.paused = false;

    const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    this._mainMenu = el('main-menu');
    this._pauseMenu = el('pause-menu');
    this._soundButtons = [el('sound-toggle-main'), el('sound-toggle-pause')].filter(Boolean);
    el('start-btn')?.addEventListener('click', () => this.beginPlay());
    el('resume-btn')?.addEventListener('click', () => this.setPaused(false));
    for (const btn of this._soundButtons) {
      btn.addEventListener('click', () => this.toggleSound());
    }
    this._syncSoundButtons();

    this.running = false;
    this.showFps = false;
    this.elapsed = 0;
    this.lastTime = 0;
    this.frameMs = 16;
    this.fps = 60;
    this._raf = 0;
    this._fallbackTimer = 0;
    this._schedToken = 0;
    this._resizeQueued = false;

    this._frame = this._frame.bind(this);
    this._onResize = this._onResize.bind(this);
    this._onVisibility = this._onVisibility.bind(this);

    this.hud.showToast('WASD OR ARROWS TO DRIVE', 2.4);
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.input.attach();
    window.addEventListener('resize', this._onResize);
    document.addEventListener('visibilitychange', this._onVisibility);
    this.resize();
    this.lastTime = performance.now();
    this._scheduleNext();
  }

  /**
   * Frame scheduling with a timer fallback (Phase 6.1 perf): some hosts
   * (unfocused/occluded embedded webviews) throttle requestAnimationFrame
   * to ~10Hz while the page is visible, even though simulation and
   * rendering cost only a few ms per frame. Whichever of rAF / an 18ms
   * timer fires first runs the frame; the loser is invalidated by token
   * (measured: ~34fps at 24ms in the throttled embedded browser).
   * With a healthy vsync the timer never wins and behaviour is unchanged.
   */
  _scheduleNext() {
    if (!this.running) return;
    const token = ++this._schedToken;
    this._raf = requestAnimationFrame((t) => {
      if (token !== this._schedToken || !this.running) return;
      clearTimeout(this._fallbackTimer);
      this._frame(t);
    });
    this._fallbackTimer = setTimeout(() => {
      if (token !== this._schedToken || !this.running || document.hidden) return;
      cancelAnimationFrame(this._raf);
      this._frame(performance.now());
    }, 18);
  }

  stop() {
    this.running = false;
    this._schedToken++;
    cancelAnimationFrame(this._raf);
    clearTimeout(this._fallbackTimer);
    this.input.detach();
    window.removeEventListener('resize', this._onResize);
    document.removeEventListener('visibilitychange', this._onVisibility);
  }

  resize() {
    const width = this.canvas.clientWidth || window.innerWidth;
    const height = this.canvas.clientHeight || window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, CONFIG.render.maxDpr);
    this.renderer.resize(width, height, dpr);
    this.camera.setViewport(width, height);
  }

  _onResize() {
    if (this._resizeQueued) return;
    this._resizeQueued = true;
    requestAnimationFrame(() => {
      this._resizeQueued = false;
      this.resize();
    });
  }

  _onVisibility() {
    if (!document.hidden) this.lastTime = performance.now();
  }

  _frame(now) {
    if (!this.running) return;

    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = clamp(rawDt, 0, 0.05);
    this.elapsed += dt;

    this.frameMs = lerp(this.frameMs, Math.min(rawDt * 1000, 100), 0.08);
    this.fps = this.frameMs > 0 ? 1000 / this.frameMs : 0;

    this._handleActions();
    const frozen = !this.started || this.paused;
    if (!frozen) {
      // Player is held still during the race countdown (revving allowed
      // next update cycle once GO fires).
      if (!this.race.isCountingDown()) this.player.update(dt, this.input);
      this.traffic.wantedLevel = this.wanted.level;
      this.traffic.update(dt, this.camera, this.player);
      this.air.update(dt, this.camera);
      let civilianHits = this.traffic.collidePlayer(this.player);
      if (this.responseDirector) {
        for (const mv of this.responseDirector.militaryGroundVehicles) {
          if (mv.collideWithPlayer(this.player)) civilianHits++;
        }
      }
      if (civilianHits > 0) {
        // Only the player's own momentum earns heat; being bumped while
        // parked or crawling should never build a wanted level.
        const blame = Math.abs(this.player.speed) - 20;
        if (blame > 10) {
          const intensity = clamp(blame / 220, 0.5, 2.5);
          this.wantedResponse.reportCrime('trafficCollision', { intensity });
          this.playerDamage = Math.min(100, (this.playerDamage || 0) + intensity * 7);
        }
      }
      if (this.player.collided) {
        this.playerDamage = Math.min(100, (this.playerDamage || 0) + dt * 6);
      } else if (Math.abs(this.player.speed) < 40) {
        this.playerDamage = Math.max(0, (this.playerDamage || 0) - dt * 1.2);
      }
      this.incidents.update(dt, this.player);
      for (const iv of this.incidents.vehicles) iv.collideWithPlayer(this.player);
      this.pedestrians.update(dt, this.player, [
        ...this.traffic.vehicles,
        ...this.police.vehicles,
        ...(this.responseDirector ? this.responseDirector.militaryGroundVehicles : []),
        ...this.incidents.vehicles,
        this.player,
      ], {
        // Phase 6 NPC context: existing clock (no second time system),
        // wanted heat for chase reactions, player speed for conversations.
        hour: this.traffic.clock ? this.traffic.clock.hour : 12,
        wantedLevel: this.wanted.level,
        playerSpeed: Math.abs(this.player.speed || 0),
        playerOnFoot: false, // Phase 7 will flip this when driving ends
        lights: this.traffic.simulation ? this.traffic.simulation.lights : null,
        simTime: this.traffic.simulation ? this.traffic.simulation.simTime : 0,
      });
      this.police.update(dt, this.player, this.wanted, this.traffic.vehicles);
      this.responseDirector.update(dt, {
        player: this.player,
        groundVehicles: [...this.traffic.vehicles, ...this.police.vehicles],
      });
      this.police.collidePlayer(this.player);
      this.wanted.update(dt, { detected: this.police.anyCanSeePlayer() });
      this.missions.update(dt, this.player);
      this.race.update(dt, this.player);
      this.audio.update({
        speed: this.player.speed,
        throttle: this.player.throttle,
        drifting: this.player.drifting,
        driftIntensity: this.player.driftIntensity,
        nitroActive: this.player.nitroActive,
        collided: this.player.collided,
      });
    }
    this.camera.update(dt, this.player);
    this.effects.update(dt, this.player.getEffectsTelemetry());

    const marker = this.race.getMarker() || this.missions.getMarker();
    this.renderer.render({
      time: this.elapsed,
      camera: this.camera,
      player: this.player,
      traffic: [
        ...(this.traffic ? this.traffic.vehicles : []),
        ...this.police.vehicles,
        ...(this.responseDirector ? this.responseDirector.militaryGroundVehicles : []),
        ...(this.incidents ? this.incidents.vehicles : []),
      ],
      airTraffic: [
        ...(this.air ? this.air.vehicles : []),
        ...(this.responseDirector ? this.responseDirector.responseAircraft : []),
      ],
      effects: this.effects,
      missionMarker: marker,
      trafficLights: this.traffic
        ? { manager: this.traffic.simulation.lights, time: this.traffic.simulation.simTime }
        : null,
      pedestrians: this.pedestrians ? this.pedestrians.vehicles : [],
      playerDamage: this.playerDamage || 0,
    });

    this._drawTimeOfDayTint();

    this.hud.update(dt, {
      player: this.player,
      camera: this.camera,
      fps: this.frameMs,
      showFps: this.showFps,
      wanted: this.wanted,
      economy: this.economy,
      mission: this.missions.getState(),
      missionMarker: marker,
      policeVehicles: this.police.vehicles,
      airVehicles: this.air ? this.air.vehicles : [],
      race: this.race.getState(),
    });

    // Development overlay (F3): spawn radii + population diagnostics.
    if (this.showFps && this.traffic) this._drawSpawnDebug();
    else {
      const panel = this._debugPanel || (this._debugPanel = document.getElementById('debug-panel'));
      if (panel) panel.hidden = true;
    }

    this.input.endFrame();
    this._scheduleNext();
  }

  /** Unified population dashboard snapshot (Phase 5 §1). */
  _dashboardSnapshot() {
    return buildDashboard({
      populationCounts: this.population.counts(),
      spawnDebug: this.traffic.getSpawnDebug(),
      simDebug: this.traffic.getSimulationDebug(),
      responseDebug: this.responseDirector ? this.responseDirector.getDebugStats() : null,
      clock: this.traffic.clock,
      districtName: this.world.locationAtPixel(this.player.x, this.player.y).name,
      wantedLevel: this.wanted.level,
      playerDamage: Math.round(this.playerDamage || 0),
      pedestrianCount: this.pedestrians ? this.pedestrians.count : 0,
      incidentCount: this.incidents ? this.incidents.incidents.length : 0,
      frameMs: this.frameMs,
      fps: this.fps,
    });
  }

  /** Spawn-system debug overlay: radii rings + population counters. */
  _drawSpawnDebug() {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const cam = this.camera;
    const dbg = this.traffic.getSpawnDebug();
    const centre = cam.worldToScreen(cam.x, cam.y);
    const rings = [
      [dbg.spawnRadiusPx, 'rgba(80,255,140,0.55)'],
      [dbg.activeRadiusPx, 'rgba(255,210,80,0.45)'],
      [dbg.cleanupRadiusPx, 'rgba(255,90,90,0.4)'],
    ];
    for (const [r, colour] of rings) {
      if (!r) continue;
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(centre.x, centre.y, r * cam.zoom, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Rings are wider than the viewport, so also tick where each ring ray
    // exits the screen edge (direction markers for the spawn band).
    const tickRings = [
      [dbg.spawnRadiusPx, 'rgba(80,255,140,0.9)'],
      [dbg.activeRadiusPx, 'rgba(255,210,80,0.7)'],
      [dbg.cleanupRadiusPx, 'rgba(255,90,90,0.6)'],
    ];
    const vw = cam.width;
    const vh = cam.height;
    for (const [r, colour] of tickRings) {
      if (!r) continue;
      ctx.strokeStyle = colour;
      for (let deg = 0; deg < 360; deg += 15) {
        const a = (deg * Math.PI) / 180;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        let t = Infinity;
        if (dx > 0.001) t = Math.min(t, (vw - centre.x) / dx);
        if (dx < -0.001) t = Math.min(t, centre.x / -dx);
        if (dy > 0.001) t = Math.min(t, (vh - centre.y) / dy);
        if (dy < -0.001) t = Math.min(t, centre.y / -dy);
        if (!Number.isFinite(t) || t <= 0) continue;
        const ex = centre.x + dx * t;
        const ey = centre.y + dy * t;
        ctx.beginPath();
        ctx.moveTo(ex - dx * 7, ey - dy * 7);
        ctx.lineTo(ex + dx * 3, ey + dy * 3);
        ctx.stroke();
      }
    }
    /* ---- Phase 5 overlays: reservations, stop lines, bounds, pursuit ---- */
    const sim = this.traffic.simulation;
    const ts = this.world.tileSize;
    const view = cam.view;
    const inView = (wx, wy, pad = 64) => wx > view.left - pad && wx < view.right + pad && wy > view.top - pad && wy < view.bottom + pad;
    // Lane dots (road tiles in view, sampled)
    ctx.fillStyle = 'rgba(120,255,160,0.20)';
    for (let ty = Math.floor(view.top / ts); ty <= Math.floor(view.bottom / ts); ty += 3) {
      for (let tx = Math.floor(view.left / ts); tx <= Math.floor(view.right / ts); tx += 3) {
        if (this.world.tileAt(tx, ty) === 3) {
          const s = cam.worldToScreen((tx + 0.5) * ts, (ty + 0.5) * ts);
          ctx.fillRect(s.x - 1, s.y - 1, 2, 2);
        }
      }
    }
    // Intersection reservations (signalized rects)
    if (sim && sim.lights) {
      for (const c of sim.lights.controllers) {
        const tl = cam.worldToScreen(c.rect.x * ts, c.rect.y * ts);
        if (!inView(c.rect.x * ts, c.rect.y * ts, 128)) continue;
        ctx.fillStyle = 'rgba(255,210,80,0.10)';
        ctx.strokeStyle = 'rgba(255,210,80,0.45)';
        ctx.lineWidth = 1;
        ctx.fillRect(tl.x, tl.y, c.rect.w * ts * cam.zoom, c.rect.h * ts * cam.zoom);
        ctx.strokeRect(tl.x, tl.y, c.rect.w * ts * cam.zoom, c.rect.h * ts * cam.zoom);
        // Stop lines per approach, coloured by live signal state
        const sideOf = { 0: 'bottom', 1: 'left', 2: 'top', 3: 'right' };
        for (let h = 0; h < 4; h++) {
          if (c.rect.sides && !c.rect.sides[sideOf[h]]) continue;
          const pt = stopLinePoint(c.rect, h, ts, 10);
          const s = cam.worldToScreen(pt.x, pt.y);
          const state = sim.lights.stateForHeading(c, h, sim.simTime);
          ctx.strokeStyle = state === 'green' ? 'rgba(80,255,140,0.95)' : state === 'yellow' ? 'rgba(255,210,80,0.95)' : 'rgba(255,90,80,0.95)';
          ctx.lineWidth = 3;
          ctx.beginPath();
          if (h === 1 || h === 3) { ctx.moveTo(s.x, s.y - 11); ctx.lineTo(s.x, s.y + 11); }
          else { ctx.moveTo(s.x - 11, s.y); ctx.lineTo(s.x + 11, s.y); }
          ctx.stroke();
        }
      }
    }
    // Pursuit lines (police → player)
    if (this.police) {
      const ps = cam.worldToScreen(this.player.x, this.player.y);
      ctx.strokeStyle = 'rgba(255,70,70,0.5)';
      ctx.lineWidth = 1;
      for (const v of this.police.vehicles) {
        const s = cam.worldToScreen(v.x, v.y);
        ctx.beginPath();
        ctx.moveTo(s.x, s.y);
        ctx.lineTo(ps.x, ps.y);
        ctx.stroke();
      }
    }
    // Vehicle collision bounds by category
    const boundGroups = [
      [this.traffic.vehicles, 'rgba(90,220,255,0.7)'],
      [this.police ? this.police.vehicles : [], 'rgba(255,80,80,0.85)'],
      [this.responseDirector ? this.responseDirector.militaryGroundVehicles : [], 'rgba(255,170,60,0.85)'],
    ];
    for (const [list, colour] of boundGroups) {
      ctx.strokeStyle = colour;
      ctx.lineWidth = 1;
      for (const v of list) {
        if (!inView(v.x, v.y)) continue;
        const s = cam.worldToScreen(v.x, v.y);
        ctx.save();
        ctx.translate(s.x, s.y);
        ctx.rotate(v.angle || 0);
        ctx.strokeRect(-(v.halfWidth || 11), -(v.halfLength || 21), (v.halfWidth || 11) * 2, (v.halfLength || 21) * 2);
        ctx.restore();
      }
    }
    // Player perception range
    {
      const ps = cam.worldToScreen(this.player.x, this.player.y);
      ctx.strokeStyle = 'rgba(120,220,255,0.5)';
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(ps.x, ps.y, 170 * cam.zoom, 0, Math.PI * 2);
      ctx.stroke();
      ctx.setLineDash([]);
    }

    const pop = dbg.population;
    const dash = this._dashboardSnapshot();
    const lines = [
      'SPAWN DEBUG (F3)',
      `radii spawn/active/cleanup: ${dbg.spawnRadiusPx}/${dbg.activeRadiusPx}/${dbg.cleanupRadiusPx}px`,
      `civilian visible=${dbg.visible} nearby=${dbg.nearby} target=${dbg.target} factor=${dbg.factor} (${dbg.district.districtKey})`,
      `population civ=${pop.civilian} police=${pop.police} air=${pop.aircraft} mission=${pop.missionCritical} pooled=${dbg.pooled}`,
      `attempts=${dbg.attempts} rejected=${dbg.rejected} spawned=${dbg.spawned} recycled=${dbg.recycled}`,
      `rejects: ${Object.entries(dbg.reasons).map(([k, v]) => `${k}=${v}`).join(' ')}`,
      `pool created=${dbg.poolStats.created} reused=${dbg.poolStats.reused}`,
      `DASHBOARD total=${dash.totalActive} ${dash.condition}@${dash.clock}(${dash.clockPhase}) tiers N/M/F=${dash.tiers.near}/${dash.tiers.medium}/${dash.tiers.far}`,
      `spawn/min=${dash.spawnRatePerMin} rej%=${dash.rejectionRate} waiting=${dash.waitingForInsertion} atRed=${dash.waitingAtRed} approaching=${dash.approachingIntersections} stuck=${dash.stuckVehicles}`,
      `budget gnd=${dash.responseBudget?.policeGround ?? 0} heli=${dash.responseBudget?.policeHeli ?? 0} milG=${dash.responseBudget?.militaryGround ?? 0} milH=${dash.responseBudget?.militaryHeli ?? 0} active=${JSON.stringify(dash.responseCounts || {})}`,
    ];
    // Text goes to a DOM panel, NOT the canvas: canvas text sits under the
    // scanline/vignette overlay and gets nearest-neighbour resampled by
    // `image-rendering: pixelated` at fractional display scaling (125% etc.),
    // which smears it in a fullscreen browser. DOM text is crisp everywhere.
    const panel = this._debugPanel || (this._debugPanel = document.getElementById('debug-panel'));
    if (panel) {
      panel.hidden = false;
      const text = lines.join('\n');
      if (panel._lastText !== text) {
        panel.textContent = text;
        panel._lastText = text;
      }
    }
  }

  /**
   * Day/night grading from the population clock (Phase 5): warm dawn/dusk
   * casts and a night overlay. Population-only before this; now visual.
   * Canvas-only (HUD is DOM and stays readable).
   */
  _drawTimeOfDayTint() {
    const clock = this.traffic?.clock;
    if (!clock) return;
    const h = clock.hour;
    let dark = 0;
    if (h >= 19 || h < 5) dark = 0.34;
    else if (h >= 17) dark = ((h - 17) / 2) * 0.34;
    else if (h < 7) dark = (1 - (h - 5) / 2) * 0.34;
    const warmDusk = Math.max(0, 1 - Math.abs(h - 18.5) / 1.6);
    const warmDawn = Math.max(0, 1 - Math.abs(h - 6) / 1.6);
    const warm = warmDusk * 0.15 + warmDawn * 0.1;
    if (dark <= 0.01 && warm <= 0.01) return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(this.renderer.dpr || 1, 0, 0, this.renderer.dpr || 1, 0, 0);
    if (warm > 0.01) {
      ctx.fillStyle = `rgba(255,150,60,${warm.toFixed(3)})`;
      ctx.fillRect(0, 0, this.camera.width, this.camera.height);
    }
    if (dark > 0.01) {
      ctx.fillStyle = `rgba(8,12,38,${dark.toFixed(3)})`;
      ctx.fillRect(0, 0, this.camera.width, this.camera.height);
    }
    ctx.restore();
  }

  /** Leave the main menu and start driving (also unlocks audio). */
  beginPlay() {
    if (this.started) return;
    this.started = true;
    if (this._mainMenu) this._mainMenu.hidden = true;
    this.audio.init();
    this.audio.setMuted(!!this._saveData.muted);
    this.hud.showToast('WASD OR ARROWS TO DRIVE', 2.4);
  }

  setPaused(paused) {
    if (!this.started) return;
    this.paused = !!paused;
    if (this._pauseMenu) this._pauseMenu.hidden = !this.paused;
    this.audio.setSuspended(this.paused);
  }

  toggleSound() {
    const muted = !this.audio.muted;
    this.audio.setMuted(muted);
    this._saveData = storeSave({ muted });
    this._syncSoundButtons();
  }

  _syncSoundButtons() {
    const label = `SOUND: ${this.audio.muted ? 'OFF' : 'ON'}`;
    for (const btn of this._soundButtons || []) btn.textContent = label;
  }

  _handleActions() {
    if (!this.started) {
      if (this.input.wasPressed('confirm')) this.beginPlay();
      return;
    }
    // Typed cheats (GTA-style): LEAVEMEALONE clears the wanted level,
    // OHHELLNO lowers it by one star.
    if (this.input.matchCheat('leavemealone')) {
      if (this.wanted.level <= 0) {
        this.hud.showToast('NO WANTED LEVEL TO CLEAR', 1.6);
      } else {
        this.wanted.clear();
        this.hud.showToast('CHEAT ACTIVATED — WANTED CLEARED', 2);
      }
    }
    if (this.input.matchCheat('ohhellno')) {
      const decreased = this.wanted.decreaseLevel(1);
      if (!decreased) {
        this.hud.showToast('NO WANTED LEVEL TO CLEAR', 1.6);
      } else if (this.wanted.level > 0) {
        // (Level 0 already toasts via onLevelChanged.)
        this.hud.showToast(`CHEAT ACTIVATED — WANTED ${'★'.repeat(this.wanted.level)}`, 2);
      }
    }
    // Don't let the M inside LEAVEMEALONE toggle mute mid-word.
    if (
      this.input.wasPressed('mute') &&
      !this.input.typingCheat(['leavemealone', 'ohhellno'])
    ) {
      this.toggleSound();
    }
    if (this.input.wasPressed('pause')) {
      this.setPaused(!this.paused);
      return;
    }
    if (this.paused) return;
    if (this.input.wasPressed('race')) this.race.toggle(this.player);
    if (this.input.wasPressed('reset')) {
      this.player.reset();
      this.camera.snapTo(this.player);
      this.effects.reset();
      this.hud.showToast('CAR RESET TO SPAWN');
    }
    if (this.input.wasPressed('debug')) {
      this.showFps = !this.showFps;
    }
  }

  /** Small hook used by the browser smoke tests and future debug tools. */
  debugApi() {
    return {
      game: this,
      world: this.world,
      player: this.player,
      camera: this.camera,
      config: CONFIG,
      assets: this.assets,
      effects: this.effects,
      stats: () => ({
        fps: Math.round(this.fps),
        frameMs: Math.round(this.frameMs * 10) / 10,
        renderer: this.renderer.stats,
        world: this.world.stats,
        connectivity: this.world.connectivity,
        player: {
          x: Math.round(this.player.x),
          y: Math.round(this.player.y),
          speed: Math.round(this.player.speed),
          lateralSpeed: Math.round(this.player.lateralSpeed),
          totalSpeed: Math.round(this.player.totalSpeed),
          angle: Math.round((this.player.angle * 180) / Math.PI),
          driftIntensity: Math.round(this.player.driftIntensity * 100) / 100,
          traction: Math.round(this.player.traction * 100) / 100,
          drifting: this.player.drifting,
          nitro: Math.round(this.player.nitroAmount),
          nitroActive: this.player.nitroActive,
          handbrake: this.player.handbrake,
          onHardSurface: this.player.onHardSurface,
        },
        effects: this.effects.stats,
        phase5: {
          started: this.started,
          paused: this.paused,
          muted: this.audio.muted,
          race: this.race.getState(),
          bestLapMs: this.race.bestLapMs,
        },
        phase6: {
          trafficCount: this.traffic.vehicles.length,
          airCount: this.air.vehicles.length,
          vehicleTypes: [...new Set(this.traffic.vehicles.map((v) => v.typeId))],
          airTypes: [...new Set(this.air.vehicles.map((v) => v.typeId))],
          airStats: { ...this.air.stats },
          spawn: this.traffic.getSpawnDebug(),
          simulation: this.traffic.getSimulationDebug(),
          response: this.responseDirector ? this.responseDirector.getDebugStats() : null,
          dashboard: this._dashboardSnapshot(),
          population: this.population.counts(),
        },
        phase4: {
          wantedLevel: this.wanted.level,
          wantedHeat: Math.round(this.wanted.heat * 10) / 10,
          cash: this.economy.cash,
          mission: this.missions.getState(),
          missionStats: { ...this.missions.stats },
          police: this.police.records.map((r) => ({
            state: r.state,
            speed: Math.round(r.vehicle.speed),
            dist: Math.round(Math.hypot(r.vehicle.x - this.player.x, r.vehicle.y - this.player.y)),
          })),
        },
        location: this.world.locationAtPixel(this.player.x, this.player.y),
      }),
      teleport: (tx, ty, angle = 0) => {
        const ts = this.world.tileSize;
        this.player.placeAt((tx + 0.5) * ts, (ty + 0.5) * ts, angle);
        this.camera.snapTo(this.player);
        this.effects.reset();
      },
    };
  }
}
