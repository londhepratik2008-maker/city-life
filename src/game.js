import { CONFIG } from './core/config.js';
import { clamp, lerp } from './core/math.js';
import { createWorld } from './world/world.js';
import { Renderer } from './rendering/renderer.js';
import { Camera } from './rendering/camera.js';
import { InputManager, DEFAULT_BINDINGS } from './input/inputManager.js';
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
import { SaveManager } from './gameplay/saveSystem.js';
import { RadioManager } from './audio/radioManager.js';
import { SettingsPanel } from './ui/settingsPanel.js';
import { TutorialManager } from './gameplay/tutorial.js';
import { MissionSystem } from './gameplay/missionSystem.js';
import { RaceManager } from './gameplay/raceManager.js';
import { loadSave, storeSave } from './gameplay/saveData.js';
import { EngineAudio } from './audio/engineAudio.js';
import { PlayerController } from './player/playerController.js';
import { ShopPanel, SHOP_ITEMS } from './player/shopPanel.js';
import { LocationPanel } from './player/locationPanel.js';
import { buildingName, vehicleName, vehiclePlate } from './player/interactions.js';
import { designateLocations, locationTitle, DEALER_MODELS } from './gameplay/locations.js';
import { VehicleOwnershipManager } from './gameplay/vehicleOwnership.js';
import { PatrolDuty } from './gameplay/patrolDuty.js';
import { GROUND_TYPES } from './traffic/vehicleCatalog.js';
import { TrafficVehicle, HEADING_VEC, HEADING_ANGLES } from './traffic/trafficVehicle.js';
import { WorldActivityManager } from './gameplay/randomEvents.js';
import { shouldExplode, isBurning, blastDamageAt, BLAST_RADIUS } from './effects/explosions.js';
import { WeatherManager, lightingAt, isBusinessOpen, businessLabel } from './gameplay/weatherManager.js';
import { AmbientAudio } from './audio/ambientAudio.js';
import { PlayerProgression } from './gameplay/progression.js';
import { CollectibleManager } from './gameplay/collectibles.js';
import { BusRouteManager } from './gameplay/busRoutes.js';
import { RailManager } from './gameplay/railManager.js';
import { NpcMemoryStore } from './ai/npcMemory.js';
import { buildNpcContext, NpcEventLog } from './ai/contextBuilder.js';
import { NpcAiService } from './ai/npcAiService.js';
import { MoodSystem } from './ai/moodSystem.js';
import { NpcVoiceManager } from './ai/voice.js';
import { NpcSoundFX } from './ai/npcSounds.js';
import { NpcInteractionController } from './ai/npcInteraction.js';
import { NpcPanel } from './ui/npcPanel.js';

const REPAINT_COLORS = [null, '#3fa7d6', '#e8c832', '#58b368', '#b565d8', '#f2f2f2', '#222831', '#ff7a1a'];
const REPAINT_NAMES = ['Stock', 'Blue', 'Yellow', 'Green', 'Purple', 'White', 'Black', 'Orange'];

/**
 * Owns the simulation: world, player, camera, renderer, input and HUD.
 * Phase 1 only needs a single update/render pass per animation frame.
 */
export class Game {
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.assets = assets;

    this.world = createWorld({ width: CONFIG.world.width, height: CONFIG.world.height });
    designateLocations(this.world); // Phase 8 functional buildings (before HUD minimap)
    // Phase 14: persistence (slots/settings) loads before input/audio.
    this.saveManager = new SaveManager();
    this.settings = this.saveManager.settings;
    this._tutorialFlags = { panel: false, saved: false };
    this._autoDprCap = 2;
    this._qualityT = 0;
    this.input = new InputManager({ ...DEFAULT_BINDINGS, ...(this.settings.keys || {}) });
    this.player = new PlayerCar(this.world);
    this.camera = new Camera(this.world, 1, 1);
    this.effects = new EffectsManager(this.world, assets);
    // Centralized vehicle population registry shared by civilian traffic,
    // police and aircraft (separate counters, protected pursuit vehicles).
    this.population = new VehiclePopulationManager();
    this.pedestrians = new PedestrianManager(this.world, { max: 56 }); // buffed from 42 after Phase 6.1 perf headroom
    // Phase A2: AI NPC memory (saved per slot, save v3) + notable-events
    // log the main NPCs react to. Session event log is not persisted.
    this.npcMemory = new NpcMemoryStore();
    this.npcEventLog = new NpcEventLog();
    this._prevNpcWeatherKind = null;
    // Phase A3: AI NPC client service + reaction-first interaction +
    // glass panel. One wiring point: everything NPC-AI flows through
    // these three objects; the rest of Game only feeds snapshots.
    this.npcAiService = new NpcAiService({ memory: this.npcMemory });
    // Probe /api/health at boot (fire-and-forget) so the HUD chip + panel
    // status are truthful from the first frame on the server build, instead
    // of showing FALLBACK until the first chat request. In the standalone
    // file:// build this fails fast and stays FALLBACK, as designed.
    void this.npcAiService.probe();
    this.moodSystem = new MoodSystem(this.npcMemory); // Phase A4
    // Phase A5: voice in/out. Callbacks only fire at runtime (after the
    // panel/interaction exist below), so referencing them is safe here.
    this.npcVoice = new NpcVoiceManager({
      settingsProvider: () => ({
        voiceInput: this.settings.npcVoiceInput !== false,
        tts: this.settings.npcTts !== false,
        volume: this.settings.npcVoiceVolume ?? 1,
        muted: this.settings.muted,
        autoSend: this.settings.npcVoiceAutoSend !== false,
      }),
      onInterim: (text) => {
        if (this.npcPanel?.inputEl) this.npcPanel.inputEl.value = String(text).slice(0, 120);
      },
      onFinalTranscript: (text) => {
        const clean = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 120);
        if (!clean || !this.npcPanel) return;
        if (!this.npcPanel.isInputOpen) this.npcPanel.openInput();
        this.npcPanel.inputEl.value = clean;
        if (this.settings.npcVoiceAutoSend !== false && this.npcInteraction?.state === 'input') {
          this.npcPanel.closeInput();
          void this.npcInteraction.respond(clean);
        }
      },
      onError: (code) => {
        if (code === 'not-supported' || code === 'not-allowed') {
          this.hud?.showToast('VOICE INPUT UNAVAILABLE IN THIS BROWSER', 1.8);
        }
      },
    });
    this.npcSounds = new NpcSoundFX({ // Phase A6: subtle procedural panel blips
      settingsProvider: () => ({ muted: this.settings.muted, volume: this.settings.masterVolume }),
    });
    this.npcInteraction = new NpcInteractionController({
      service: this.npcAiService,
      memory: this.npcMemory,
      tileSize: this.world.tileSize,
      hooks: {
        getContext: () => this._buildNpcContext(),
        onInstantEmote: (ped) => {
          // Instant local reaction: face the player + speech emote.
          const focal = this.controller?.focal;
          if (focal && this.pedestrians._faceToward) {
            this.pedestrians._faceToward(ped, focal.x - ped.x, focal.y - ped.y, 1, true);
          }
          ped.aiEmote = 'speech';
          this.npcSounds?.playPop();
          // Open the panel in its thinking state right away: one chat box,
          // one flow (thinking -> live/fallback line), never an empty gap.
          this.npcPanel?.showThinking();
        },
        onShow: ({ profile, reply }) => {
          this.moodSystem?.noteReply(profile.id, profile, reply, this.elapsed || 0);
          this.npcPanel?.show({ profile, reply, statusText: this.npcAiService.statusLabel() });
          this.npcVoice?.speak(reply.line, profile); // Phase A5 TTS (honours toggles + master mute)
          this.npcSounds?.playReceive();
        },
        onThinking: () => this.npcPanel?.showThinking(),
        onInputOpen: () => this.npcPanel?.openInput(),
        onGoodbye: ({ line }) => this.npcPanel?.showGoodbye(line),
        onClose: (reason) => {
          this.npcVoice?.cancel(); // Phase A5: never talk over a closed panel
          if (reason === 'walked-away') {
            // Let the goodbye line read briefly before the panel fades.
            setTimeout(() => this.npcPanel?.close(), 1400);
          } else {
            this.npcPanel?.close();
          }
        },
      },
    });
    this.npcPanel = new NpcPanel({
      onSubmit: (text) => {
        this.npcSounds?.playSend();
        this.npcPanel.closeInput();
        void this.npcInteraction.respond(text);
      },
      onCancel: () => this.npcInteraction.cancelInput(),
      onFadeTimeout: () => this.npcInteraction.close('fade'),
      onInputCaptureChange: (capturing) => this.input.setInputCapture(capturing),
      onMicStart: () => this._onNpcMicStart?.(),
      onMicEnd: () => this._onNpcMicEnd?.(),
      reduceMotion: () => !!this.settings.reduceFlash,
    });
    this._refreshNpcKeyHint();
    // Phase A5: unsupported browsers get a disabled MIC button + note;
    // hold-[V] works via a raw window listener because InputManager
    // capture mode (active while typing) suppresses wasPressed().
    if (this.npcPanel?.micBtn && !this.npcVoice.inputSupported) {
      this.npcPanel.micBtn.disabled = true;
      this.npcPanel.micBtn.title = 'Voice input not supported in this browser';
      this.npcPanel.micBtn.textContent = 'NO MIC';
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.repeat) return;
        const code = this.input.bindings.npcTalk?.[0];
        if (code && e.code === code && this.npcPanel?.isInputOpen && this.npcVoice?.inputSupported) {
          e.preventDefault();
          this._onNpcMicStart();
        }
      });
      window.addEventListener('keyup', (e) => {
        const code = this.input.bindings.npcTalk?.[0];
        if (code && e.code === code && this.npcVoice?.isListening) {
          e.preventDefault();
          this._onNpcMicEnd();
        }
      });
    }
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
      if (level > prev) {
        this.npcEventLog?.log(`wanted level rose to ${level} star${level === 1 ? '' : 's'}`, this.elapsed || 0);
        this.hud.showToast(`WANTED LEVEL ${'★'.repeat(level)}`, 2);
      }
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

    // Phase 7: on-foot character + driving/on-foot mode machine. Separate
    // from PlayerCar (vehicle physics) and TrafficVehicle (AI) — see
    // playerController.js for the possession sync design.
    this.controller = new PlayerController(this.world, this.player, {
      onToast: (text, dur) => this.hud.showToast(text, dur),
      onShopOpen: (building) => {
        const hour = this.traffic.clock ? this.traffic.clock.hour : 12;
        if (!isBusinessOpen('shop', hour)) {
          this.controller.closeShop();
          this.hud.showToast(`${buildingName(building).toUpperCase()} IS CLOSED — OPENS 09:00`, 2);
          return;
        }
        this._tutorialFlags.panel = true;
        this.shop.open(building);
      },
      onEnterVehicle: (v) => {
        // Phase 10: entering a vehicle applies ITS ownership record
        // (upgrades/paint/fuel/damage); unowned cars run stock setup.
        this._odoBase = this.player.physics.distanceTravelled || 0;
        if (v) {
          const rec = v._storageId ? this.storage.get(v._storageId) : null;
          if (rec) {
            this.storage.setActive(rec.id);
            this.storage.applyToPlayerCar(rec, this.player);
            this.playerDamage = rec.damage || 0;
          } else {
            this.player.engineLevel = 0;
            this.player.tireLevel = 0;
            this.player.nitroLevel = 0;
            this.player.customColor = v.customColor || null;
            this.player.applyUpgrades();
            this.playerDamage = Math.min(100, v.damage || 0);
            this.player.fuel = Number.isFinite(v._fuel) ? v._fuel : 100;
          }
          // Bugfix: detonation sets player.wrecked, which makes _burnFuel
          // zero ALL input. Possessing a live car must clear it — otherwise
          // you can enter another car after yours explodes but cannot drive
          // it. (Re-entering your OWN wreck keeps the flag via its record.)
          if ((v.damage || 0) < 100) { this.player.wrecked = false; this.player._exploded = false; }
        } else {
          const own = this.storage.ownRecord();
          this.storage.setActive(own.id);
          this.storage.applyToPlayerCar(own, this.player);
          this.playerDamage = own.damage || 0;
        }
      },
      onExitVehicle: (v) => {
        // Phase 10: capture the driven setup back into its record (+odometer).
        const odoDelta = (this.player.physics.distanceTravelled || 0) - (this._odoBase || 0);
        if (v) {
          const rec = v._storageId ? this.storage.get(v._storageId) : null;
          if (rec) {
            this.storage.captureFromPlayerCar(rec, this.player, this.playerDamage, odoDelta);
            v.damage = rec.damage;
            v._fuel = rec.fuel;
            v.customColor = rec.customColor;
            v._upgrades = { ...rec.upgrades };
          } else {
            v.damage = Math.max(v.damage || 0, Math.round(this.playerDamage || 0));
            v._fuel = this.player.fuel;
            v.customColor = this.player.customColor;
            v._upgrades = { engine: this.player.engineLevel || 0, tires: this.player.tireLevel || 0, nitro: this.player.nitroLevel || 0 };
          }
          // Body is back with your own car: mirror its record again.
          const own = this.storage.ownRecord();
          this.storage.setActive(own.id);
          this.storage.applyToPlayerCar(own, this.player);
          this.playerDamage = own.damage || 0;
          this.player._exploded = (own.damage || 0) >= 100;
          this.player.wrecked = (own.damage || 0) >= 100;
        } else {
          const own = this.storage.ownRecord();
          this.storage.captureFromPlayerCar(own, this.player, this.playerDamage, odoDelta);
        }
      },
      onLocation: (target) => this._openLocation(target),
      onBuildingEnter: (b) => this.hud.showToast(`ENTERED ${buildingName(b).toUpperCase()}`, 2),
      onStationEnter: () => {
        if (this.wanted.level > 0) this.wanted.clear(); // fires WANTED CLEARED toast
        else this.hud.showToast('POLICE STATION — ALL QUIET', 1.6);
      },
    });
    this.controller.resetOnFootToVehicle();
    this.shop = new ShopPanel({
      getCash: () => this.economy.cash,
      onBuy: (key, price) => this._buyShopItem(key, price),
      onClose: () => this.controller.closeShop(),
    });
    // Phase 8: functional-location panel + owned-vehicle storage + patrol duty.
    this.locationPanel = new LocationPanel({
      getCash: () => this.economy.cash,
      onAction: (key, action) => this._runLocationAction(key, action),
      onActionDone: () => this._refreshLocationActions(),
      onClose: () => { this._clearPreview(); this.controller.closeShop(); },
    });
    this.storage = new VehicleOwnershipManager(); // Phase 10 ownership registry
    // Phase 11/12: weather (on the existing clock), progression, collectibles.
    this.weather = new WeatherManager();
    this._weatherState = this.weather.getState();
    this.progression = new PlayerProgression();
    this.collectibles = new CollectibleManager(this.world);
    this.patrol = new PatrolDuty();
    this.displayVehicles = []; // dealership previews (render-only)
    this._openTarget = null;
    this._previewVehicle = null;

    // Phase 5: time-trial racing, engine audio, main menu / pause.
    // Phase 14: active slot data (migrated from legacy on first boot)
    // merged over legacy defaults; legacy best-lap wins if newer.
    {
      const legacyData = loadSave();
      const slotData = this.saveManager.loadActive().data || {};
      this._saveData = { ...legacyData, ...slotData };
      if (legacyData.bestLapMs && (!slotData.bestLapMs || legacyData.bestLapMs < slotData.bestLapMs)) {
        this._saveData.bestLapMs = legacyData.bestLapMs;
      }
    }
    this._applySaveData(this._saveData);
    this.race = new RaceManager(this.world, {
      roadGraph: this.police.graph,
      onNotify: (text, duration) => this.hud.showToast(text, duration),
    });
    // Phase 9: wrap the legacy delivery manager in the modular mission
    // framework (story chapters, dynamic generation, random events).
    // this.missions keeps the same getState/getMarker/update contract.
    {
      const legacyMissions = this.missions;
      this.missions = new MissionSystem(this.world, this.economy, {
        legacy: legacyMissions,
        raceManager: this.race,
        roadGraph: this.police.graph,
        onNotify: (text, duration) => this.hud.showToast(text, duration),
        onMissionEvent: (kind, mission) => {
          this.wantedResponse.missionEvent(kind, mission);
          if (kind === 'complete') this._onMissionXp(mission);
        },
        apiProvider: CONFIG.missionsFramework?.apiProvider || null,
        // Classic Expansion: embodied taxi passengers (PedestrianManager pool).
        passengerService: {
          spawn: (x, y) => this.pedestrians.spawnPassengerAt(x, y),
          board: (ped, vehicle) => this.pedestrians.boardPassenger(ped, vehicle),
          drop: (ped, x, y) => this.pedestrians.dropPassenger(ped, x, y),
          remove: (ped) => this.pedestrians.releasePassenger(ped),
        },
      });
      this.missions.load(this._saveData.missions);
    }
    // Phase 13: random world events/activities director (services into
    // traffic, race, incidents and weather live on Game below).
    this.worldEvents = new WorldActivityManager(this.world, {
      onToast: (text, dur) => this.hud.showToast(text, dur),
      onReward: (cash, xp, label) => {
        this.economy.earn(cash, 'worldEvent');
        this._gainXp(xp);
      },
      services: {
        startRace: (player) => {
          const ok = this.race.start(player);
          return { ok, total: this.race.checkpoints.length };
        },
        spawnCongestion: (player) => this._spawnCongestion(player),
        releaseCongestion: (cars) => this._releaseCongestion(cars),
        breakdown: (player) => this._breakdownCar(player),
        fixBreakdown: (v) => this._releaseBrokenCar(v, true),
        releaseBreakdown: (v) => this._releaseBrokenCar(v, false),
        spawnSpecial: (player) => this._spawnSpecialVehicle(player),
        despawnSpecial: (v) => this._despawnSpecialVehicle(v),
        incident: (player) => this._incidentEvent(player),
        setWeather: (kind, intensity) => this.weather.setKind(kind, intensity),
      },
    });
    this.worldEvents.load(this._saveData.worldEvents);
    // Classic Expansion transit: bus loop + scheduled surface trains.
    this.rail = new RailManager(this.world);
    this._ride = null; // {kind:'bus'|'train', bus|train} while riding transit as a passenger
    {
      const stops = (this.world.locations || []).filter((l) => l.kind === 'busStop');
      this.buses = new BusRouteManager(this.world, this.police.graph, stops, {
        onEvent: (ev) => {
          const focal = this.controller ? this.controller.focal : this.player;
          if (ev.type === 'playerStop') {
            this.economy.earn(40, 'busRoute');
            this._gainXp(10, `BUS STOP ${ev.stop.name.toUpperCase()}`);
          } else if (ev.type === 'arrived' && focal
            && Math.hypot(ev.bus.x - focal.x, ev.bus.y - focal.y) < 650) {
            this.hud.showToast(`BUS AT ${ev.stop.name.toUpperCase()}`, 1.8);
          }
        },
      });
    }
    this.audio = new EngineAudio();
    this.audio.setMuted(this.settings.muted);
    this.ambient = new AmbientAudio(); // Phase 11 environmental sound
    this.ambient.setMuted(this.settings.muted);
    // Phase 15: radio + tutorial + settings panel.
    this.radio = new RadioManager();
    this.radio.setStationIndex(this.settings.radioStation);
    this.radio.setVolume(this.settings.musicVolume * this.settings.masterVolume);
    this.radio.setMuted(this.settings.muted);
    this.tutorial = new TutorialManager({
      onStep: (text) => this.hud.setTutorial(text),
      onDone: () => { this.saveManager.saveSettings({ tutorialDone: true }); },
    });
    if (this.settings.tutorialDone) this.tutorial.done = true;
    this.settingsPanel = new SettingsPanel({
      getSettings: () => this.settings,
      onChange: (patch) => this._applySettings(patch),
      getBindings: () => this.input.bindings,
      onKeybind: (action, code) => this._rebind(action, code),
      onRadioNext: () => this._cycleRadio(),
      getRadioLabel: () => this.radio.stationLabel(),
    });
    this.started = false; // main menu shown until START ENGINE
    this.paused = false;

    const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    this._mainMenu = el('main-menu');
    this._pauseMenu = el('pause-menu');
    this._soundButtons = [el('sound-toggle-main'), el('sound-toggle-pause')].filter(Boolean);
    el('start-btn')?.addEventListener('click', () => this.beginPlay());
    el('continue-btn')?.addEventListener('click', () => this.beginPlay());
    el('settings-btn-main')?.addEventListener('click', () => this.settingsPanel.open());
    el('settings-btn-pause')?.addEventListener('click', () => this.settingsPanel.open());
    el('pause-save-btn')?.addEventListener('click', () => {
      const res = this._saveGameProgress();
      this.hud.showToast(res?.ok ? `SAVED TO SLOT ${this.settings.activeSlot}` : 'SAVE FAILED', 2);
    });
    el('tutorial-skip')?.addEventListener('click', () => this.tutorial.skip());
    // Phase 14: main-menu save-slot status + continue visibility.
    {
      const info = this.saveManager.slotInfo(this.settings.activeSlot);
      const cont = el('continue-btn');
      if (cont && info.exists) cont.hidden = false;
      const infoEl = el('save-info');
      if (infoEl && info.exists) {
        const when = info.savedAt ? new Date(info.savedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
        infoEl.textContent = `Slot ${info.slot} · $${(info.cash || 0).toLocaleString('en-US')} · chapter ${info.storyChapter}${when ? ' · ' + when : ''}`;
      }
    }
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
    const dpr = Math.min(window.devicePixelRatio || 1, this._effectiveDprCap ? this._effectiveDprCap() : CONFIG.render.maxDpr);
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
      // Phase 7 mode machine: E exits (driving) / interacts (on foot);
      // on foot the character moves instead of the car. Shop-open freezes
      // the player actor only — the city keeps simulating.
      if (this.shop.isOpen && this.input.wasPressed('interact')) this.shop.close();
      if (this.locationPanel.isOpen && this.input.wasPressed('interact')) this.locationPanel.close();
      // Classic Expansion: riding transit as a passenger replaces free control.
      const riding = !!this._ride;
      if (riding) this._updateRide(dt);
      else this.controller.update(dt, this.input, this._interactionCtx());
      const onFoot = this.controller.onFoot;
      const focal = this.controller.focal;
      // Player is held still during the race countdown (revving allowed
      // next update cycle once GO fires).
      if (!riding && !onFoot && !this.race.isCountingDown()) this.player.update(dt, this.input);
      if (!riding) this.controller.syncPossessed();
      // Phase 11: weather on the existing clock; traffic slows in rain/fog.
      {
        const hourNow = this.traffic.clock ? this.traffic.clock.hour : 12;
        const locNow = this.world.locationAtPixel(focal.x, focal.y);
        this._weatherState = this.weather.update(dt, hourNow, locNow ? locNow.key : 'default');
        // Phase A2: notable weather change for NPC reactions.
        if (this._weatherState.kind !== this._prevNpcWeatherKind) {
          if (this._prevNpcWeatherKind !== null && (this._weatherState.kind === 'rain' || this._weatherState.kind === 'storm')) {
            this.npcEventLog?.log(`${this._weatherState.kind} started`, this.elapsed || 0);
          }
          this._prevNpcWeatherKind = this._weatherState.kind;
        }
        this.traffic.weatherSpeedFactor = this._weatherState.trafficSpeedFactor;
        // Phase 12: first-visit district XP + collectible stashes.
        if (this.progression.visitDistrict(locNow?.key)) {
          this._gainXp(15, `Discovered ${locNow.name}`);
        }
        const stash = riding ? null : this.collectibles.tryCollect(focal.x, focal.y);
        if (stash) {
          this.economy.earn(stash.reward, 'collectible');
          this.progression.counters.collectibles++;
          this._gainXp(10, `STASH FOUND +$${stash.reward}`);
        }
      }
      // Highway spawn cheat: type 'highway' to spawn a vehicle on the highway near the player
      if (this.input.checkHighwayCheat()) {
        const spawned = this.traffic.cheatSpawnNearPlayer(focal);
        this.hud?.showToast(spawned ? 'CHEAT: VEHICLE SPAWNED' : 'CHEAT: NO ROAD NEARBY', 1.8);
      }
      this.traffic.wantedLevel = this.wanted.level;
      this.traffic.update(dt, this.camera, focal);
      this.air.update(dt, this.camera);
      // Classic Expansion transit simulation (buses kinematic, trains scheduled).
      if (this.buses) {
        this.buses.update(dt, {
          playerDrivenBus: this.controller.possessed && this.controller.possessed.isBus ? this.controller.possessed : null,
        });
      }
      if (this.rail) this.rail.update(dt);
      let civilianHits = 0;
      if (!onFoot) {
        civilianHits = this.traffic.collidePlayer(this.player);
        if (this.responseDirector) {
          for (const mv of this.responseDirector.militaryGroundVehicles) {
            if (mv.collideWithPlayer(this.player)) civilianHits++;
          }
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
      if (!onFoot && this.player.collided) {
        this.playerDamage = Math.min(100, (this.playerDamage || 0) + dt * 6);
      } else if (!onFoot && Math.abs(this.player.speed) < 40) {
        this.playerDamage = Math.max(0, (this.playerDamage || 0) - dt * 1.2);
      }
      this.incidents.update(dt, focal);
      if (!onFoot) for (const iv of this.incidents.vehicles) iv.collideWithPlayer(this.player);
      this.pedestrians.update(dt, focal, [
        ...this.traffic.vehicles,
        ...(this.buses ? this.buses.vehicles : []),
        ...this.police.vehicles,
        ...(this.responseDirector ? this.responseDirector.militaryGroundVehicles : []),
        ...this.incidents.vehicles,
        ...(onFoot ? [] : [this.player]),
      ], {
        // Phase 6 NPC context: existing clock (no second time system),
        // wanted heat for chase reactions, player speed for conversations.
        hour: this.traffic.clock ? this.traffic.clock.hour : 12,
        wantedLevel: this.wanted.level,
        playerSpeed: onFoot ? this.controller.character.speed : Math.abs(this.player.speed || 0),
        playerOnFoot: onFoot,
        densityScale: this._weatherState?.pedDensityScale ?? 1, // Phase 11 rain/fog thins crowds
        lights: this.traffic.simulation ? this.traffic.simulation.lights : null,
        simTime: this.traffic.simulation ? this.traffic.simulation.simTime : 0,
      });
      this._updateNpcInteraction(); // Phase A3: NPC notices player -> reaction -> [G] respond
      this.police.update(dt, focal, this.wanted, this.traffic.vehicles);
      this.responseDirector.update(dt, {
        player: focal,
        groundVehicles: [...this.traffic.vehicles, ...this.police.vehicles],
      });
      if (!onFoot) this.police.collidePlayer(this.player);
      this._checkCarFires(); // Phase 16 flames/detonations
      this.wanted.update(dt, { detected: this.police.anyCanSeePlayer() });
      this.missions.update(dt, this.player, {
        driving: this.controller.driving,
        possessedVehicle: this.controller.possessed || null,
        ownedCount: this.storage.count,
        hour: this.traffic.clock ? this.traffic.clock.hour : 12,
        wantedLevel: this.wanted.level,
      });
      this.race.update(dt, this.player);
      // Phase 13: random world events (own lifecycle; never during missions).
      this.worldEvents.update(dt, {
        player: { x: focal.x, y: focal.y },
        driving: this.controller.driving,
        speed: Math.abs(this.player.speed || 0),
        districtKey: this.world.locationAtPixel(focal.x, focal.y)?.key || 'default',
        hour: this.traffic.clock ? this.traffic.clock.hour : 12,
        tier: this.missions.progressionTier || 0,
        weatherKind: this._weatherState?.kind || 'clear',
        busy: !!this.missions.active || (this.race.phase !== 'idle' && this.race.phase !== 'finished'),
        racePhase: this.race.phase,
      });
      if (this.patrol.active && !onFoot) {
        const res = this.patrol.update(this.player.x, this.player.y);
        if (res.event === 'checkpoint') {
          this.economy.earn(res.reward, 'patrol');
          this._gainXp(5);
          this.hud.showToast(`CHECKPOINT! +$${res.reward}`, 1.8);
        } else if (res.event === 'complete') {
          this.economy.earn(res.reward, 'patrol');
          this._gainXp(25);
          this.hud.showToast(`PATROL COMPLETE! +$${res.reward}`, 2.4);
        }
      }
      this.ambient.update(dt, {
        weather: this._weatherState,
        hour: this.traffic.clock ? this.traffic.clock.hour : 12,
        districtKey: this.world.locationAtPixel(focal.x, focal.y)?.key || 'default',
      });
      this.audio.update({
        speed: onFoot ? 0 : this.player.speed,
        throttle: onFoot ? false : this.player.throttle,
        drifting: onFoot ? false : this.player.drifting,
        driftIntensity: onFoot ? 0 : this.player.driftIntensity,
        nitroActive: onFoot ? false : this.player.nitroActive,
        collided: onFoot ? false : this.player.collided,
      });
      this.radio.update(dt);
      // Phase 15: collision sparks on impact edge + tutorial progression.
      if (this.player.collided && !this._prevCollided) {
        this.effects.spawnSparks(this.player.x, this.player.y, 12);
        this.npcEventLog?.log('crashed a car', this.elapsed || 0); // Phase A2 notable event
      }
      this._prevCollided = !!this.player.collided;
      this.tutorial.update({
        speed: Math.abs(this.player.speed || 0),
        missionActive: !!this.missions.getState(),
        onFoot,
        onFootMoved: this.controller.character.walkCycle > 40,
        panelOpened: this._tutorialFlags.panel,
        saved: this._tutorialFlags.saved,
      });
    }
    // Phase 15: accessibility shake gate + auto quality (DPR cap).
    if (!this.settings.shake) this.camera.shake = 0;
    if (this.settings.quality === 'auto') {
      this._qualityT -= dt;
      if (this._qualityT <= 0) {
        this._qualityT = 4;
        if (this.frameMs > 26 && (this._autoDprCap || 2) > 1) { this._autoDprCap = 1; this.resize(); }
        else if (this.frameMs < 13.5 && (this._autoDprCap || 2) < 2) { this._autoDprCap = 2; this.resize(); }
      }
    }
    this.camera.update(dt, this.controller.focal);
    this.effects.update(dt, this.player.getEffectsTelemetry(), this._burningNow || []);

    const marker = this.race.getMarker() || this.missions.getMarker() || this.worldEvents.getMarker() || this.patrol.marker();
    this.renderer.render({
      time: this.elapsed,
      camera: this.camera,
      player: this.player,
      traffic: [
        // Possessed car is drawn in the player slot instead (Phase 7).
        ...(this.traffic ? this.traffic.vehicles.filter((v) => !v.playerControlled) : []),
        ...(this.buses ? this.buses.vehicles.filter((v) => !v.playerControlled) : []),
        ...this.police.vehicles,
        ...(this.responseDirector ? this.responseDirector.militaryGroundVehicles : []),
        ...(this.incidents ? this.incidents.vehicles : []),
        ...this.displayVehicles,
      ],
      playerVehicle: this.controller.possessed,
      // Hidden while riding transit (seated inside bus/train, not on the roof).
      character: this.controller.onFoot && !this._ride ? this.controller.character : null,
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
      weather: this.settings.reduceFlash ? { ...this._weatherState, thunderFlash: 0 } : this._weatherState,
      lighting: lightingAt(this.traffic.clock ? this.traffic.clock.hour : 12),
      collectibles: this.collectibles.points.filter((p) => !this.collectibles.isCollected(p.id)),
      trains: this.rail ? this.rail.trains : null,
    });

    this._drawTimeOfDayTint();

    this.hud.setInteractPrompt(
      this.controller.shopOpen || !this.controller.prompt ? null : this.controller.prompt.label);
    // Phase 11 weather chip (temperature from hour + weather).
    {
      const wx = this._weatherState;
      if (wx) {
        const hour = this.traffic.clock ? this.traffic.clock.hour : 12;
        const temp = Math.round(19 + 6 * Math.sin(((hour - 6) / 24) * Math.PI * 2) - (wx.rain || 0) * 4 - (wx.fog || 0) * 2);
        const phase = lightingAt(hour).phase;
        this.hud.setWeatherLabel(`${phase.toUpperCase()} · ${wx.kind.toUpperCase()} ${temp}°`);
      }
    }
    this.hud.update(dt, {
      player: this.controller.focal,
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
      progression: this.progression,
      score: this.progression.scoreFor(this.missions.stats?.completed || 0, !!this.missions.storyDone),
      transit: {
        buses: this.buses ? this.buses.vehicles : [],
        trains: this.rail ? this.rail.trains.map((t) => ({ x: this.rail.centreOf(t), y: t.y })) : [],
      },
      // Phase A1: gold minimap markers for the five named main NPCs.
      mainNpcs: this.pedestrians ? this.pedestrians.mainNpcMarkers() : null,
      // Phase A3: visible AI mode indicator (live / mock / fallback).
      aiStatus: this.npcAiService?.statusLabel(),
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
    // Phase 11: shared lighting factors (same curve the renderer and
    // headlights use) + storm gloom darkening.
    const light = lightingAt(clock.hour);
    const storm = this._weatherState?.storm || 0;
    const dark = Math.min(0.55, light.night * 0.34 + storm * 0.18);
    // Classic Expansion named phases: noon glare, sunset fire, dusk violet.
    const warm = light.dusk * 0.15 + light.dawn * 0.1 + (light.sunset || 0) * 0.16;
    const noonGlow = light.noon || 0;
    const duskViolet = light.phase === 'dusk' || light.phase === 'sunset' ? light.dusk : 0;
    if (dark <= 0.01 && warm <= 0.01 && noonGlow <= 0.01 && duskViolet <= 0.01) return;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.setTransform(this.renderer.dpr || 1, 0, 0, this.renderer.dpr || 1, 0, 0);
    if (noonGlow > 0.01) {
      ctx.fillStyle = `rgba(255,248,214,${(noonGlow * 0.055).toFixed(3)})`;
      ctx.fillRect(0, 0, this.camera.width, this.camera.height);
    }
    if (warm > 0.01) {
      ctx.fillStyle = `rgba(255,150,60,${warm.toFixed(3)})`;
      ctx.fillRect(0, 0, this.camera.width, this.camera.height);
    }
    if (duskViolet > 0.01) {
      ctx.fillStyle = `rgba(72,60,152,${(duskViolet * 0.09).toFixed(3)})`;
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
    this.ambient.init();
    this.radio.init();
    this._applySettings({}); // applies persisted volumes/mute/quality
    if (!this.settings.tutorialDone) this.tutorial.start();
    this.hud.showToast('WASD OR ARROWS TO DRIVE', 2.4);
  }

  setPaused(paused) {
    if (!this.started) return;
    this.paused = !!paused;
    if (this.paused) this.npcInteraction?.close('paused'); // Phase A3: panel never lingers over pause menu (also releases input capture via panel)
    if (this._pauseMenu) this._pauseMenu.hidden = !this.paused;
    this.audio.setSuspended(this.paused);
  }

  /* ------------------------------------------- Phase 14 persistence -- */

  /** Apply a flat save-data bag to all live systems (boot + slot load). */
  _applySaveData(data) {
    if (!data || typeof data !== 'object') return;
    if (data.economy) this.economy.load(data.economy);
    if (data.cash != null) this.economy.cash = data.cash;
    this.progression.load(data.progression);
    this.collectibles.load(data.collectibles);
    this.storage.load(data.storage || []);
    const ownRec = this.storage.ownRecord();
    ownRec.upgrades.engine = Math.max(ownRec.upgrades.engine, data.engineLevel || 0);
    ownRec.upgrades.tires = Math.max(ownRec.upgrades.tires, data.tireLevel || 0);
    if (!ownRec.customColor && data.customColor) ownRec.customColor = data.customColor;
    if (data.fuel != null) ownRec.fuel = data.fuel;
    this.storage.applyToPlayerCar(ownRec, this.player);
    this.playerDamage = ownRec.damage || 0;
    if (data.playerPos) {
      this.player.placeAt(data.playerPos.x, data.playerPos.y, data.playerPos.angle || 0);
      this.controller?.resetOnFootToVehicle();
    }
    if (this.missions?.load) this.missions.load(data.missions);
    if (this.worldEvents?.load) this.worldEvents.load(data.worldEvents);
    if (data.npcAi && this.npcMemory) this.npcMemory.load(data.npcAi); // Phase A2 (v3 field; absent on old saves)
    if (this.race && Number.isFinite(data.bestLapMs) && data.bestLapMs > 0) {
      this.race.bestLapMs = Math.max(this.race.bestLapMs || 0, data.bestLapMs);
    }
  }

  _effectiveDprCap() {
    if (this.settings.quality === 'low') return 1;
    if (this.settings.quality === 'high') return 2;
    return this._autoDprCap || 2;
  }

  _applySettings(patch) {
    this.settings = this.saveManager.saveSettings(patch);
    const s = this.settings;
    this.audio?.setMuted(s.muted);
    this.audio?.setMasterVolume(s.masterVolume);
    this.audio?.setEngineVolume(s.engineVolume);
    this.ambient?.setMuted(s.muted);
    this.ambient?.setVolumes(s.masterVolume, s.ambientVolume);
    this.radio?.setMuted(s.muted);
    this.radio?.setVolume(s.musicVolume * s.masterVolume);
    this.radio?.setStationIndex(s.radioStation);
    this.resize();
    return s;
  }

  _rebind(action, code) {
    this.input.bindings[action] = [code];
    const keys = { ...(this.settings.keys || {}), [action]: [code] };
    this.saveManager.saveSettings({ keys });
    this.settings = this.saveManager.settings;
    if (action === 'npcRespond') this._refreshNpcKeyHint();
    this.hud.showToast(`${action.toUpperCase()} → ${code.replace(/^Key/, '')}`, 1.6);
  }

  _cycleRadio() {
    const label = this.radio.nextStation();
    this.saveManager.saveSettings({ radioStation: this.radio.stationIndex });
    this.settings = this.saveManager.settings;
    const dj = this.radio.djLine();
    this.hud.showToast(dj || `RADIO: ${label.toUpperCase()}`, 2.4);
    return label;
  }

  /* ------------------------------------------- Classic Expansion riding -- */

  /** Position of the vehicle the player is currently riding. */
  _ridePosition() {
    const ride = this._ride;
    if (!ride) return null;
    if (ride.kind === 'bus') return { x: ride.bus.x, y: ride.bus.y, angle: ride.bus.angle || 0 };
    const centre = this.rail.centreOf(ride.train);
    return { x: centre, y: ride.train.y, angle: ride.train.dir > 0 ? Math.PI / 2 : -Math.PI / 2 };
  }

  _updateRide(dt) {
    const pos = this._ridePosition();
    if (!pos) { this._ride = null; return; }
    // Sync the on-foot character only: PlayerCar x/y are getter-only
    // (physics proxies) — assigning them threw every frame and aborted
    // the sync. The parked car correctly stays where it was left.
    this.controller.character.placeAt(pos.x, pos.y, pos.angle);
    if (this.input.wasPressed('interact')) this._alightRide();
  }

  _alightRide() {
    const ride = this._ride;
    if (!ride) return;
    const pos = this._ridePosition();
    this._ride = null;
    let spot = pos;
    if (ride.kind === 'bus' && this.buses) {
      let best = null, bd = Infinity;
      for (const s of this.buses.stops) {
        const d = Math.hypot(s.x - pos.x, s.y - pos.y);
        if (d < bd) { bd = d; best = s; }
      }
      if (best) spot = { x: best.x + 14, y: best.y + 18 };
      this.progression.recordActivity('bus');
      this._gainXp(10, 'BUS RIDE COMPLETE');
      this.hud.showToast('OFF THE BUS — MIND THE TRAFFIC', 1.8);
    } else if (ride.kind === 'train' && this.rail) {
      let best = null, bd = Infinity;
      for (const s of this.rail.stations) {
        const d = Math.abs(s.x - pos.x);
        if (d < bd) { bd = d; best = s; }
      }
      if (best) spot = { x: best.x, y: best.y };
      this.progression.recordActivity('train');
      this._gainXp(10, 'TRAIN RIDE COMPLETE');
      this.hud.showToast('OFF THE TRAIN', 1.8);
    }
    if (spot) {
      this.controller.character.placeAt(spot.x, spot.y, 0);
    }
    this.camera.snapTo(this.controller.focal);
  }

  _teleportPlayer(x, y) {
    // On-foot teleport only (subway): the parked car stays where it was left.
    this.controller.character.placeAt(x, y, 0);
    this.camera.snapTo(this.controller.focal);
  }

  _loadSlot(n) {
    const loaded = this.saveManager.loadSlot(n);
    if (!loaded.data) {
      this.hud.showToast(`SLOT ${n} IS EMPTY`, 1.8);
      return false;
    }
    this.saveManager.saveSettings({ activeSlot: n });
    this.settings = this.saveManager.settings;
    if (this.race && this.race.phase !== 'idle') this.race.abort();
    if (this.worldEvents?.active) {
      this.worldEvents._cleanup(this.worldEvents.active, false);
      this.worldEvents.active = null;
    }
    if (this.missions) this.missions.active = null;
    this._ride = null; // Classic Expansion: loading cancels any transit ride
    this._applySaveData(loaded.data);
    this.hud.showToast(`LOADED SLOT ${n}${loaded.source === 'backup' ? ' (RECOVERED)' : ''}`, 2.2);
    return true;
  }

  /* ------------------------------------------------ Phase 12 progression -- */

  _gainXp(amount, label) {
    const res = this.progression.addXp(amount);
    if (res.leveledUp) this.hud.showToast(`LEVEL ${this.progression.level} — ${this.progression.title.toUpperCase()}!`, 2.6);
    else if (label) this.hud.showToast(`${label} +${Math.round(amount)} XP`, 1.2);
    this._checkAchievements();
    return res;
  }

  _onMissionXp(mission) {
    if (mission?.category === 'taxi') this.progression.recordActivity('taxi');
    const table = { story: 60, delivery: 20, taxi: 20, race: 30, timetrial: 30, collection: 25, exploration: 15, timed: 25, district: 20, event: 15 };
    const base = table[mission?.category] || 15;
    this._gainXp(Math.round(base * (1 + this.progression.level * 0.05)));
  }

  _checkAchievements() {
    const unlocked = this.progression.evaluateAchievements(this.progression.snapshot({
      missionsCompleted: this.missions.stats?.completed || 0,
      storyDone: !!this.missions.storyDone,
      vehiclesOwned: this.storage.count,
      lifetimeEarned: this.economy.totalEarned,
    }));
    for (const a of unlocked) this.hud.showToast(`ACHIEVEMENT: ${a.title.toUpperCase()} (+${a.xp} XP)`, 3);
    return unlocked;
  }

  /* --------------------------------------- Phase 16 fire & explosions -- */

  /** All damageable ground vehicles (for fire checks + blast splash). */
  _allDamagedVehicles() {
    return [
      ...(this.traffic ? this.traffic.vehicles : []),
      ...(this.police ? this.police.vehicles : []),
      ...(this.responseDirector ? this.responseDirector.militaryGroundVehicles : []),
      ...(this.incidents ? this.incidents.vehicles : []),
    ];
  }

  /**
   * Per-frame fire/explosion sweep: flames at damage>=65, detonation
   * at 100 (once per vehicle life). Splash can chain-detonate neighbours
   * on following frames. Player car detonates into a wrecked state and
   * ejects the player on foot; repairs clear the wrecked flags.
   */
  _checkCarFires() {
    const burning = [];
    const vehicles = this._allDamagedVehicles();
    for (const v of vehicles) {
      if (isBurning(v)) burning.push(v);
      if (shouldExplode(v)) this._explodeTrafficVehicle(v, vehicles);
    }
    // Player car (own or possessed): damage lives in playerDamage.
    const p = this.player;
    if ((this.playerDamage || 0) >= 65) burning.push({ x: p.x, y: p.y, damage: this.playerDamage });
    if ((this.playerDamage || 0) >= 100 && !p._exploded) this._explodePlayerCar(vehicles);
    this._burningNow = burning;
  }

  _blastEffects(x, y) {
    this.effects.spawnExplosion(x, y);
    this.audio.boom(1);
    const dCam = Math.hypot(x - this.camera.x, y - this.camera.y);
    if (dCam < 900) this.camera.shake = Math.max(this.camera.shake || 0, Math.min(7, 320 / (dCam + 80)));
    if (dCam < 900) this.hud.showToast('VEHICLE EXPLODED!', 2.2);
  }

  _blastSplash(x, y, vehicles, exclude) {
    for (const o of vehicles) {
      if (!o || o === exclude) continue;
      const d = Math.hypot(o.x - x, o.y - y);
      const dmg = blastDamageAt(d);
      if (dmg > 0) o.damage = Math.min(100, (o.damage || 0) + dmg);
    }
    // Player splash: damage if driving another car nearby, knockback if on foot.
    const focal = this.controller.focal;
    const dp = Math.hypot(focal.x - x, focal.y - y);
    if (dp < BLAST_RADIUS + 15 && !(this.controller.possessed && this._blastSource === this.controller.possessed)) {
      if (this.controller.onFoot) {
        const ch = this.controller.character;
        const ang = Math.atan2(ch.x - x, -(ch.y - y));
        const kx = x + Math.sin(ang) * 140;
        const ky = y - Math.cos(ang) * 140;
        if (ch.canStand(kx, ky)) ch.placeAt(kx, ky, ang);
        ch.stamina = Math.max(0, ch.stamina - 25);
      } else if (dp < BLAST_RADIUS) {
        this.playerDamage = Math.min(100, (this.playerDamage || 0) + blastDamageAt(dp));
      }
    }
  }

  _explodeTrafficVehicle(v, vehicles) {
    v._exploded = true;
    this._blastSource = v;
    v.speed = 0;
    v.targetSpeed = 0;
    v.state = 'stopped';
    this._blastEffects(v.x, v.y);
    this._blastSplash(v.x, v.y, vehicles, v);
    this._blastSource = null;
    // If the player was driving this car, eject them beside the wreck.
    if (this.controller.possessed === v) {
      this.playerDamage = 100;
      this.player._exploded = true; // prevent a second immediate detonation as "player car"
      this.controller.parkCar();
      this.controller.exitVehicle();
    }
  }

  _explodePlayerCar(vehicles) {
    const p = this.player;
    p._exploded = true;
    p.wrecked = true;
    this._blastSource = p;
    this._blastEffects(p.x, p.y);
    this._blastSplash(p.x, p.y, vehicles, null);
    this._blastSource = null;
    // Eject a driver from the wreck (speed gate passes: car is stopped).
    this.controller.parkCar();
    if (this.controller.driving) this.controller.exitVehicle();
    this.hud.showToast('YOUR CAR EXPLODED!', 2.4);
  }

  /* ------------------------------------------- Phase 13 event services -- */

  _eventHeading(player) {
    const hi = ((Math.round((player.angle || 0) / (Math.PI / 2)) % 4) + 4) % 4;
    return { hi, vec: HEADING_VEC[hi], angle: HEADING_ANGLES[hi] };
  }

  _spawnCongestion(player) {
    const { hi, vec, angle } = this._eventHeading(player);
    const spot = this._roadSpotNear(player.x + vec.x * 300, player.y + vec.y * 300);
    if (!spot) return null;
    const typeIds = ['sedan_silver', 'taxi_yellow', 'van_white', 'pickup_teal', 'sedan_black'];
    const cars = [];
    for (let i = 0; i < typeIds.length; i++) {
      const x = spot.x - vec.x * i * 52;
      const y = spot.y - vec.y * i * 52;
      if (this.world.isSolidAtPixel(x, y)) continue;
      const type = GROUND_TYPES[typeIds[i]];
      const v = this.traffic.director.spawnManager.acquire({ x, y, angle, headingIndex: hi }, type, 0);
      v.speed = 0;
      v.targetSpeed = 0;
      v._parkedOwned = true; // hold: TrafficVehicleAI overwrites targetSpeed every frame
      v.state = 'stopped';
      v.brake = 1;
      this.population.register(v, { category: 'civilian', state: 'active' });
      this.traffic.simulation.attachAI(v);
      if (!this.traffic.vehicles.includes(v)) this.traffic.vehicles.push(v);
      cars.push(v);
    }
    if (!cars.length) return null;
    const farPoint = this._roadSpotNear(spot.x + vec.x * 280, spot.y + vec.y * 280) || { x: spot.x + vec.x * 280, y: spot.y + vec.y * 280 };
    return { cars, farPoint };
  }

  _releaseCongestion(cars) {
    for (const v of cars || []) {
      if (!v || !this.population.has(v)) continue;
      v._parkedOwned = false; // AI resumes on its own
      v._initTargetTile(this.world);
      v.state = 'cruise';
    }
  }

  _breakdownCar(player) {
    const fx = Math.sin(player.angle || 0);
    const fy = -Math.cos(player.angle || 0);
    let best = null;
    let bd = 750;
    for (const v of this.traffic.vehicles) {
      if (v.playerControlled || v._parkedOwned || (v.type && v.type.isPolice)) continue;
      if (Math.abs(v.speed || 0) < 15 || (v.damage || 0) >= 80) continue;
      const dx = v.x - player.x;
      const dy = v.y - player.y;
      const d = Math.hypot(dx, dy);
      if (d > bd) continue;
      if ((dx * fx + dy * fy) / (d || 1) < 0.25) continue; // must be ahead
      bd = d;
      best = v;
    }
    if (!best) return null;
    best.damage = 88;
    best.speed = 0;
    best.targetSpeed = 0;
    best._parkedOwned = true; // hold in place (AI would overwrite targetSpeed)
    best.state = 'stopped';
    best.brake = 1;
    best.hazards = true;
    return { vehicle: best };
  }

  _releaseBrokenCar(v, fixed) {
    if (!v) return;
    v.hazards = false;
    v._parkedOwned = false;
    v.damage = fixed ? 20 : Math.min(85, v.damage || 85);
    v._initTargetTile(this.world);
    v.state = 'cruise';
  }

  _spawnSpecialVehicle(player) {
    const anchors = (this.world.locations || []).filter((l) => l.kind === 'dealership' || l.kind === 'garage');
    const anchor = anchors.length ? anchors[Math.floor(Math.random() * anchors.length)].entrance : { x: player.x + 500, y: player.y };
    const spot = this._roadSpotNear(anchor.x, anchor.y) || this._roadSpotNear(player.x + 500, player.y);
    if (!spot) return null;
    const typeIds = ['super_yellow', 'sport_red', 'super_lime'];
    const type = GROUND_TYPES[typeIds[Math.floor(Math.random() * typeIds.length)]];
    const v = this.traffic.director.spawnManager.acquire(spot, type, 0);
    v.customColor = '#e8c832';
    v._parkedOwned = true;
    v.speed = 0;
    v.targetSpeed = 0;
    v.state = 'stopped';
    this.population.register(v, { category: 'civilian', state: 'active' });
    this.traffic.simulation.attachAI(v);
    if (!this.traffic.vehicles.includes(v)) this.traffic.vehicles.push(v);
    return { vehicle: v };
  }

  _despawnSpecialVehicle(v) {
    if (!v || v.playerControlled) return; // player is driving it: let it go
    if (!this.population.has(v)) return;
    this.population.unregister(v);
    this.traffic.director.spawnManager.release(v);
    this.traffic.vehicles = this.traffic.vehicles.filter((o) => o !== v);
  }

  _incidentEvent(player) {
    const inc = this.incidents.tryPlace(player);
    if (!inc) return null;
    return { x: inc.vehicle.x, y: inc.vehicle.y };
  }

  /** Phase 7 shop purchase. Returns {ok, message} for the panel. */
  _buyShopItem(key, price) {
    const item = SHOP_ITEMS[key];
    if (!item) return { ok: false, message: '' };
    const damageNow = this.controller.possessed
      ? (this.controller.possessed.damage || 0)
      : (this.playerDamage || 0);
    const needsRepair = damageNow > 0;
    const needsNitro = this.player.nitroAmount < CONFIG.nitro.capacity - 0.5;
    const needed = key === 'repair' ? needsRepair : key === 'nitro' ? needsNitro : (needsRepair || needsNitro);
    if (!needed) return { ok: false, message: 'Nothing to do — already in top shape.' };
    if (!this.economy.spend(price, `shop:${key}`)) return { ok: false, message: 'Not enough cash.' };
    if (key !== 'nitro') {
      this.playerDamage = 0;
      this.player.wrecked = false;
      this.player._exploded = false;
      if (this.controller.possessed) { this.controller.possessed.damage = 0; this.controller.possessed._exploded = false; }
      else this.storage.ownRecord().damage = 0;
    }
    if (key !== 'repair') this.player.refillNitro();
    this.progression.counters.repairs += key === 'nitro' ? 0 : 1;
    this._gainXp(key === 'tuneup' ? 10 : 5);
    this.hud.showToast(`${item.label.toUpperCase()} — $${price}`, 1.8);
    return { ok: true, message: 'Done. Thanks for stopping by!' };
  }

  /* ------------------------------------------------ Phase 8 locations -- */

  /** Nearest serviced vehicle to the character (own car or a parked civilian). */
  _serviceVehicle() {
    const ch = this.controller.character;
    let best = null;
    let bestD = 260;
    const dOwn = Math.hypot(this.player.x - ch.x, this.player.y - ch.y);
    if (dOwn < bestD) { best = { kind: 'own' }; bestD = dOwn; }
    for (const v of this.traffic.vehicles) {
      if (v.playerControlled || (v.type && v.type.isPolice) || (v.damage || 0) >= 100) continue;
      const d = Math.hypot(v.x - ch.x, v.y - ch.y);
      if (d < bestD) { best = { kind: 'traffic', vehicle: v }; bestD = d; }
    }
    return best;
  }

  _svcDamage(svc) { return svc.kind === 'own' ? (this.playerDamage || 0) : (svc.vehicle.damage || 0); }

  /** Phase 10: ownership record behind a service vehicle, if any. */
  _svcRecord(svc) {
    if (!svc) return null;
    if (svc.kind === 'own') return this.storage.ownRecord();
    return svc.vehicle._storageId ? this.storage.get(svc.vehicle._storageId) : null;
  }

  /** Phase 10: upgrade levels for a service vehicle (record or live car). */
  _svcUpgrades(svc) {
    if (!svc) return { engine: 0, tires: 0, nitro: 0 };
    const rec = this._svcRecord(svc);
    if (rec) return rec.upgrades;
    if (svc.kind === 'own') return { engine: this.player.engineLevel || 0, tires: this.player.tireLevel || 0, nitro: this.player.nitroLevel || 0 };
    return svc.vehicle._upgrades || { engine: 0, tires: 0, nitro: 0 };
  }
  _svcFuelNow(svc) { return svc.kind === 'own' ? this.player.fuel : (Number.isFinite(svc.vehicle._fuel) ? svc.vehicle._fuel : 100); }

  _roadSpotNear(px, py) {
    const ts = this.world.tileSize;
    const cx = Math.floor(px / ts);
    const cy = Math.floor(py / ts);
    const dirs = [[0, -1, 0], [1, 0, 1], [0, 1, 2], [-1, 0, 3]];
    for (let r = 0; r <= 14; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          const tx = cx + dx;
          const ty = cy + dy;
          if (this.world.tileAt(tx, ty) !== 3) continue; // ROAD
          let headingIndex = 0;
          for (const [hx, hy, hi] of dirs) {
            if (this.world.tileAt(tx + hx, ty + hy) === 3) { headingIndex = hi; break; }
          }
          return {
            x: (tx + 0.5) * ts, y: (ty + 0.5) * ts,
            angle: [0, Math.PI / 2, Math.PI, -Math.PI / 2][headingIndex],
            headingIndex,
          };
        }
      }
    }
    return null;
  }

  _spawnStoredVehicle(rec, nearPoint) {
    const type = GROUND_TYPES[rec.typeId];
    if (!type) return null;
    const spot = this._roadSpotNear(nearPoint.x, nearPoint.y);
    if (!spot) return null;
    const v = this.traffic.director.spawnManager.acquire(spot, type, 0);
    v.damage = rec.damage || 0;
    v.customColor = rec.customColor || null;
    v._fuel = Number.isFinite(rec.fuel) ? rec.fuel : 100;
    v._upgrades = { ...(rec.upgrades || { engine: 0, tires: 0, nitro: 0 }) };
    v._storageId = rec.id;
    // Phase 10: owned cars stay parked until entered (they must not
    // drive away as AI traffic after purchase/retrieval).
    v._parkedOwned = true;
    v.speed = 0;
    v.targetSpeed = 0;
    v.state = 'stopped';
    this.population.register(v, { category: 'civilian', state: 'active' });
    this.traffic.simulation.attachAI(v);
    if (!this.traffic.vehicles.includes(v)) this.traffic.vehicles.push(v);
    return v;
  }

  _liveStoredVehicle(recId) {
    return this.traffic.vehicles.find((v) => v._storageId === recId) || null;
  }

  _storeServiceVehicle(target) {
    const svc = this._serviceVehicle();
    if (!svc) return { ok: false, message: 'Bring a vehicle here first.' };
    const anchor = target.location ? target.location.entrance : (target.lot ? { x: target.x, y: target.y } : { x: this.controller.character.x, y: this.controller.character.y });
    if (svc.kind === 'own') {
      const own = this.storage.ownRecord();
      this.storage.captureFromPlayerCar(own, this.player, this.playerDamage, 0);
      this.storage.setActive(own.id);
      // Park your car at the storage point (it stays where it really is).
      const spot = this._roadSpotNear(anchor.x, anchor.y);
      if (spot) this.player.placeAt(spot.x, spot.y, spot.angle);
      this.controller.resetOnFootToVehicle();
      return { ok: true, message: 'Your car is stored here. Retrieve it any time.' };
    }
    const v = svc.vehicle;
    // Already-owned live vehicle: update its record instead of duplicating.
    let rec = v._storageId ? this.storage.get(v._storageId) : null;
    if (rec) {
      rec.damage = v.damage || 0;
      rec.fuel = Number.isFinite(v._fuel) ? v._fuel : rec.fuel;
      rec.customColor = v.customColor || rec.customColor;
      if (v._upgrades) rec.upgrades = { ...v._upgrades };
    } else {
      rec = this.storage.add({
        typeId: v.typeId || (v.type && v.type.id) || 'sedan_silver',
        label: vehicleName(v), plate: vehiclePlate(v), kind: 'traffic',
        damage: v.damage || 0, fuel: Number.isFinite(v._fuel) ? v._fuel : 100,
        customColor: v.customColor || null,
        upgrades: v._upgrades || { engine: 0, tires: 0, nitro: 0 },
      });
      rec.plate = vehiclePlate({ id: rec.id * 7919 });
      rec.vin = `${rec.plate}-${String(rec.typeId).replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}`;
    }
    // Remove the live car from the civilian population (back to the pool).
    this.population.unregister(v);
    this.traffic.director.spawnManager.release(v);
    this.traffic.vehicles = this.traffic.vehicles.filter((o) => o !== v);
    return { ok: true, message: `${rec.label} (${rec.plate}) stored.` };
  }

  _clearPreview() {
    this.displayVehicles = [];
    this._previewVehicle = null;
  }

  _showPreview(typeId, nearPoint) {
    const type = GROUND_TYPES[typeId];
    if (!type) return false;
    const spot = this._roadSpotNear(nearPoint.x, nearPoint.y);
    if (!spot) return false;
    const v = new TrafficVehicle(this.world, { x: spot.x, y: spot.y, angle: spot.angle, headingIndex: spot.headingIndex, speed: 0, type });
    v.damage = 0;
    this._previewVehicle = v;
    this.displayVehicles = [v];
    return true;
  }

  _startPatrol() {
    const points = [];
    const ts = this.world.tileSize;
    let px = this.player.x;
    let py = this.player.y;
    for (let tries = 0; tries < 400 && points.length < 3; tries++) {
      const tx = 8 + Math.floor(Math.random() * (this.world.width - 16));
      const ty = 8 + Math.floor(Math.random() * (this.world.height - 16));
      if (this.world.tileAt(tx, ty) !== 3) continue;
      const x = (tx + 0.5) * ts;
      const y = (ty + 0.5) * ts;
      const d = Math.hypot(x - px, y - py);
      if (d < 700 || d > 3000) continue;
      points.push({ x, y });
      px = x; py = y;
    }
    if (!points.length) return { ok: false, message: 'No patrol route available right now.' };
    this.patrol.start(points);
    return { ok: true, message: `Patrol duty: hit ${points.length} checkpoints. Follow the marker!` };
  }

  _openLocation(target) {
    // Phase 11 business schedules: closed locations refuse entry.
    const hour = this.traffic.clock ? this.traffic.clock.hour : 12;
    if (target.kind && !isBusinessOpen(target.kind, hour)) {
      this.controller.closeShop();
      const name = target.location?.name || target.label || 'It';
      this.hud.showToast(`${name.toUpperCase()} IS CLOSED — ${businessLabel(target.kind, hour).replace('Closed · opens ', 'opens ')}`, 2.2);
      return;
    }
    this._openTarget = target;
    this._tutorialFlags.panel = true;
    const built = this._buildLocationPanel(target);
    this.locationPanel.open(built);
  }

  _refreshLocationActions() {
    if (!this._openTarget || !this.locationPanel.isOpen) return;
    const built = this._buildLocationPanel(this._openTarget);
    this.locationPanel.setActions(built.actions);
  }

  _buildLocationPanel(target) {
    const loc = target.location || null;
    const kind = target.kind;
    const title = loc ? `${locationTitle(kind)} — ${loc.name.toUpperCase()}` : locationTitle(kind);
    const actions = [];
    const svc = this._serviceVehicle();
    const noVehicle = !svc;
    const add = (key, label, price = 0, disabled = false) => actions.push({ key, label, price, disabled });

    if (kind === 'gas') {
      const price = loc && loc.fuelPrice ? loc.fuelPrice : 1.2;
      const fuelNow = svc ? this._svcFuelNow(svc) : this.player.fuel;
      const missing = Math.max(0, 100 - fuelNow);
      add('gas_fill', `Fill tank (${Math.round(missing)} units @ $${price.toFixed(2)})`,
        Math.ceil(missing * price), noVehicle || missing < 1);
      add('gas_25', 'Add 25 units', Math.ceil(Math.min(25, missing) * price), noVehicle || missing < 1);
    } else if (kind === 'garage') {
      const up = this._svcUpgrades(svc);
      add('repair', 'Repair vehicle', 120, noVehicle || this._svcDamage(svc) <= 0);
      add('repaint', 'Repaint vehicle', 80, noVehicle);
      add('engine_up', `Engine tune Lv${up.engine} → ${Math.min(3, up.engine + 1)}`, 350, noVehicle || up.engine >= 3);
      add('tire_up', `Tires/grip Lv${up.tires} → ${Math.min(3, up.tires + 1)}`, 300, noVehicle || up.tires >= 3);
      add('nitro_up', `Nitro tank Lv${up.nitro} → ${Math.min(3, up.nitro + 1)}`, 250, noVehicle || up.nitro >= 3);
      add('store_vehicle', 'Store this vehicle here', 0, noVehicle);
      // Collection management (Phase 10): select / sell owned vehicles.
      for (const rec of this.storage.records) {
        const live = rec.kind === 'traffic' ? this._liveStoredVehicle(rec.id) : null;
        const isActive = this.storage.activeId === rec.id;
        add(`select_${rec.id}`, `${isActive ? 'Active: ' : 'Drive: '}${rec.label} · ${rec.plate}`, 0, !!live && isActive);
        if (rec.kind !== 'own') add(`sell_${rec.id}`, `Sell ${rec.label} (+$${this.storage.sellPrice(rec)})`, 0, false);
      }
    } else if (kind === 'hospital') {
      const hurt = (this.playerDamage || 0) > 0 || this.controller.character.stamina < 100;
      add('treatment', 'Treatment & recovery', 60, !hurt);
      add('rest', 'Rest until morning', 0);
    } else if (kind === 'restaurant') {
      add('meal', 'Meal', 15, this.controller.character.stamina >= 95);
      add('feast', 'Chef special feast', 35, this.controller.character.stamina >= 100);
    } else if (kind === 'dealership') {
      const completed = this.missions.stats?.completed || 0;
      for (const m of DEALER_MODELS) {
        const locked = completed < (m.unlockAt || 0);
        add(`buy_${m.typeId}`, locked ? `Buy ${m.label} (locked: ${m.unlockAt} missions)` : `Buy ${m.label}`, m.price, locked);
        add(`preview_${m.typeId}`, `Preview ${m.label}`, 0);
      }
    } else if (kind === 'safehouse' || kind === 'parking') {
      // Phase 14: multi-slot save/load.
      for (const n of [1, 2, 3]) {
        const info = this.saveManager.slotInfo(n);
        add(`save_slot_${n}`, `Save → Slot ${n}`, 0);
        add(`load_slot_${n}`, info.exists ? `Load Slot ${n} ($${info.cash})` : `Load Slot ${n} — empty`, 0, !info.exists);
      }
      if (kind === 'safehouse') add('sleep', 'Sleep until morning', 0);
      add('store_vehicle', 'Store vehicle here', 0, noVehicle);
      for (const rec of this.storage.records.slice(0, 4)) {
        const live = rec.kind === 'traffic' ? this._liveStoredVehicle(rec.id) : null;
        add(`retrieve_${rec.id}`, `${live ? 'Vehicle out:' : 'Retrieve'} ${rec.label} · ${rec.plate}`, 0, !!live);
      }
      if (!this.storage.records.length) add('none', 'No stored vehicles yet', 0, true);
    } else if (kind === 'station') {
      add('patrol_start', this.patrol.active ? `Patrol duty (${this.patrol.remaining} checkpoints left)` : 'Start patrol duty', 0, this.patrol.active);
      add('pay_fines', 'Pay fines & turn yourself in', Math.max(0, this.wanted.level) * 150, this.wanted.level <= 0);
    } else if (kind === 'busStop') {
      // Classic Expansion: call the loop bus here, or ride it.
      const stop = this.buses ? this.buses.stopNear(loc.x, loc.y, 120) : null;
      const nearest = this.buses ? this.buses.nearestBus(loc.x, loc.y) : null;
      const busHere = stop && this.buses
        ? (this.buses.busAtStop(stop) || (nearest && Math.hypot(nearest.x - loc.x, nearest.y - loc.y) < 300 ? nearest : null))
        : null;
      add('call_bus', 'Call the bus to this stop', 0, !stop);
      add('ride_bus', busHere ? 'Board the bus (E to alight)' : 'Board the bus (none nearby yet)', 0, !busHere);
      if (stop) add('bus_route', `${stop.name} · Loop ${this.buses.stops.length} stops`, 0, true);
    } else if (kind === 'railStation') {
      const st = loc.station;
      const idx = st && this.rail ? this.rail.stations.indexOf(st) : -1;
      const train = st && this.rail ? (this.rail.dwellingAt(idx) || this.rail.nearStation(st, 340)) : null;
      add('board_train', train ? 'Board the train (E to alight at a station)' : 'Board the train (next train approaching…)', 0, !train);
    } else if (kind === 'subwayEntrance') {
      const subs = (this.world.locations || []).filter((l) => l.kind === 'subwayEntrance');
      subs.forEach((s, i) => {
        if (s !== loc) add(`subway_${i}`, `Ride subway to ${s.name} #${i + 1}`, 5);
      });
    }
    return { title, actions, message: noVehicle && (kind === 'gas' || kind === 'garage') ? 'No vehicle nearby — bring yours here.' : '' };
  }

  _runLocationAction(key, action) {
    const target = this._openTarget;
    if (!target) return { ok: false, message: '' };
    const loc = target.location || null;
    const svc = this._serviceVehicle();
    const spend = (price) => {
      if (!price) return true;
      if (!this.economy.spend(price, `location:${key}`)) { this.hud.showToast('NOT ENOUGH CASH', 1.5); return false; }
      return true;
    };

    if (key === 'gas_fill' || key === 'gas_25') {
      if (!svc) return { ok: false, message: 'No vehicle nearby.' };
      const price = loc && loc.fuelPrice ? loc.fuelPrice : 1.2;
      const missing = Math.max(0, 100 - this._svcFuelNow(svc));
      if (missing < 1) return { ok: false, message: 'Tank is already full.' };
      const units = key === 'gas_fill' ? missing : Math.min(25, missing);
      const cost = Math.ceil(units * price);
      if (!spend(cost)) return { ok: false, message: 'Not enough cash.' };
      if (svc.kind === 'own') this.player.addFuel(units);
      else svc.vehicle._fuel = Math.min(100, this._svcFuelNow(svc) + units);
      return { ok: true, message: `Added ${Math.round(units)} units for $${cost}.` };
    }
    if (key === 'repair') {
      if (!svc || this._svcDamage(svc) <= 0) return { ok: false, message: 'Nothing to repair.' };
      if (!spend(120)) return { ok: false, message: 'Not enough cash.' };
      if (svc.kind === 'own') { this.playerDamage = 0; this.player.wrecked = false; this.player._exploded = false; }
      else { svc.vehicle.damage = 0; svc.vehicle._exploded = false; }
      const repairRec = this._svcRecord(svc);
      if (repairRec) repairRec.damage = 0;
      if (this.controller.possessed) { this.controller.possessed.damage = 0; this.controller.possessed._exploded = false; }
      this.progression.counters.repairs++;
      this._gainXp(5);
      return { ok: true, message: 'Vehicle repaired.' };
    }
    if (key === 'repaint') {
      if (!svc) return { ok: false, message: 'No vehicle nearby.' };
      if (!spend(80)) return { ok: false, message: 'Not enough cash.' };
      const current = svc.kind === 'own' ? this.player.customColor : svc.vehicle.customColor;
      const next = (REPAINT_COLORS.indexOf(current) + 1) % REPAINT_COLORS.length;
      const colour = REPAINT_COLORS[next];
      if (svc.kind === 'own') this.player.customColor = colour;
      else svc.vehicle.customColor = colour;
      const paintRec = this._svcRecord(svc);
      if (paintRec) paintRec.customColor = colour;
      return { ok: true, message: `Repainted ${REPAINT_NAMES[next]}.` };
    }
    if (key === 'engine_up' || key === 'tire_up' || key === 'nitro_up') {
      // Phase 10: upgrades belong to the vehicle record (or the live
      // unowned car's _upgrades), never globally to the player body.
      if (!svc) return { ok: false, message: 'No vehicle nearby.' };
      const which = key === 'engine_up' ? 'engine' : key === 'tire_up' ? 'tires' : 'nitro';
      const price = which === 'engine' ? 350 : which === 'tires' ? 300 : 250;
      const rec = this._svcRecord(svc);
      const levels = rec ? rec.upgrades : (svc.vehicle._upgrades || (svc.vehicle._upgrades = { engine: 0, tires: 0, nitro: 0 }));
      if ((levels[which] || 0) >= 3) return { ok: false, message: 'Already max level.' };
      if (!spend(price)) return { ok: false, message: 'Not enough cash.' };
      levels[which]++;
      if (svc.kind === 'own') this.storage.applyToPlayerCar(rec, this.player);
      return { ok: true, message: `Upgrade fitted — ${which} level ${levels[which]}.` };
    }
    if (key === 'store_vehicle') return this._storeServiceVehicle(target);
    if (key === 'treatment') {
      if (!spend(60)) return { ok: false, message: 'Not enough cash.' };
      this.playerDamage = 0;
      this.controller.character.stamina = 100;
      return { ok: true, message: 'Patched up and feeling fresh.' };
    }
    if (key === 'rest' || key === 'sleep') {
      this.traffic.clock.setHour(8);
      this.controller.character.stamina = 100;
      if (key === 'sleep' && this.wanted.level > 0) this.wanted.clear();
      return { ok: true, message: 'Rested until morning.' };
    }
    if (key === 'meal' || key === 'feast') {
      const price = key === 'meal' ? 15 : 35;
      if (!spend(price)) return { ok: false, message: 'Not enough cash.' };
      const ch = this.controller.character;
      ch.stamina = Math.min(100, ch.stamina + (key === 'meal' ? 60 : 100));
      return { ok: true, message: key === 'meal' ? 'Tasty. Stamina restored.' : 'Feast! Fully energised.' };
    }
    if (key.startsWith('preview_')) {
      const typeId = key.slice('preview_'.length);
      const near = loc ? loc.entrance : { x: this.controller.character.x, y: this.controller.character.y };
      return this._showPreview(typeId, near)
        ? { ok: true, message: 'There it is — parked outside. Buy it below!' }
        : { ok: false, message: 'No room to show it here.' };
    }
    if (key.startsWith('buy_')) {
      const model = DEALER_MODELS.find((m) => m.typeId === key.slice(4));
      if (!model) return { ok: false, message: '' };
      const completed = this.missions.stats?.completed || 0;
      if (completed < (model.unlockAt || 0)) return { ok: false, message: `Locked — complete ${model.unlockAt} missions first.` };
      if (!spend(model.price)) return { ok: false, message: 'Not enough cash.' };
      const rec = this.storage.add({ typeId: model.typeId, label: model.label, kind: 'traffic' });
      rec.plate = vehiclePlate({ id: rec.id * 7919 });
      rec.vin = `${rec.plate}-${String(rec.typeId).replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}`;
      const near = loc ? loc.entrance : { x: this.controller.character.x, y: this.controller.character.y };
      const live = this._spawnStoredVehicle(rec, near);
      if (live) {
        this.storage.setActive(rec.id);
        this.progression.counters.purchases++;
        this._gainXp(30);
      }
      this._clearPreview();
      return { ok: live ? true : false, message: live ? `${model.label} bought — ${rec.plate}, delivered outside!` : 'Bought, but no room to deliver it here.' };
    }
    if (key.startsWith('select_')) {
      const rec = this.storage.get(Number(key.slice('select_'.length)));
      if (!rec) return { ok: false, message: 'That vehicle is gone.' };
      this.storage.setActive(rec.id);
      const near = loc ? loc.entrance : { x: this.controller.character.x, y: this.controller.character.y };
      if (rec.kind === 'own') {
        const spot = this._roadSpotNear(near.x, near.y);
        if (spot) { this.player.placeAt(spot.x, spot.y, spot.angle); this.controller.resetOnFootToVehicle(); }
        this.storage.applyToPlayerCar(rec, this.player);
        this.playerDamage = rec.damage || 0;
        return { ok: true, message: `Active vehicle: ${rec.label} · ${rec.plate}` };
      }
      if (this._liveStoredVehicle(rec.id)) return { ok: true, message: `Active vehicle: ${rec.label} · ${rec.plate} (already out)` };
      const live = this._spawnStoredVehicle(rec, near);
      return live
        ? { ok: true, message: `Active vehicle: ${rec.label} · ${rec.plate} — delivered outside` }
        : { ok: false, message: 'No room to bring it here.' };
    }
    if (key.startsWith('sell_')) {
      const rec = this.storage.get(Number(key.slice('sell_'.length)));
      if (!rec) return { ok: false, message: 'That vehicle is gone.' };
      if (rec.kind === 'own') return { ok: false, message: 'Your original car cannot be sold.' };
      const price = this.storage.sellPrice(rec);
      const live = this._liveStoredVehicle(rec.id);
      if (live) {
        this.population.unregister(live);
        this.traffic.director.spawnManager.release(live);
        this.traffic.vehicles = this.traffic.vehicles.filter((o) => o !== live);
      }
      this.storage.remove(rec.id);
      this.economy.earn(price, 'vehicleSale');
      return { ok: true, message: `Sold ${rec.label} (${rec.plate}) for $${price}.` };
    }
    if (key.startsWith('retrieve_')) {
      const rec = this.storage.get(Number(key.slice('retrieve_'.length)));
      if (!rec) return { ok: false, message: 'That vehicle is gone.' };
      const near = loc ? loc.entrance : (target.lot ? { x: target.x, y: target.y } : { x: this.controller.character.x, y: this.controller.character.y });
      if (rec.kind === 'own') {
        const spot = this._roadSpotNear(near.x, near.y);
        if (!spot) return { ok: false, message: 'No room to retrieve it here.' };
        this.player.placeAt(spot.x, spot.y, spot.angle);
        this.storage.setActive(rec.id);
        this.storage.applyToPlayerCar(rec, this.player);
        this.playerDamage = rec.damage || 0;
        this.controller.resetOnFootToVehicle();
        return { ok: true, message: 'Your car is right here.' };
      }
      if (this._liveStoredVehicle(rec.id)) return { ok: false, message: 'That vehicle is already out.' };
      const live = this._spawnStoredVehicle(rec, near);
      if (live) this.storage.setActive(rec.id);
      return live
        ? { ok: true, message: `${rec.label} (${rec.plate}) retrieved.` }
        : { ok: false, message: 'No room to retrieve it here.' };
    }
    // Classic Expansion transit actions.
    if (key === 'call_bus' && this.buses) {
      const stop = loc ? this.buses.stopNear(loc.x, loc.y, 120) : null;
      if (!stop) return { ok: false, message: 'No bus stop here.' };
      this.buses.callBus(stop);
      return { ok: true, message: `Bus called — rolling to ${stop.name}.` };
    }
    if (key === 'ride_bus' && this.buses) {
      const stop = loc ? this.buses.stopNear(loc.x, loc.y, 120) : null;
      const bus = stop ? (this.buses.busAtStop(stop) || this.buses.nearestBus(loc.x, loc.y)) : null;
      if (!bus || !stop || Math.hypot(bus.x - loc.x, bus.y - loc.y) > 320) {
        return { ok: false, message: 'No bus close enough yet — call one first.' };
      }
      this._ride = { kind: 'bus', bus };
      this.locationPanel.close();
      this.hud.showToast('ON THE BUS — press E to alight at a stop', 2.2);
      return { ok: true, message: '' };
    }
    if (key === 'board_train' && this.rail) {
      const st = loc && loc.station;
      const idx = st ? this.rail.stations.indexOf(st) : -1;
      const train = st ? (this.rail.dwellingAt(idx) || this.rail.nearStation(st, 340)) : null;
      if (!train) return { ok: false, message: 'No train at this station right now.' };
      this._ride = { kind: 'train', train };
      this.locationPanel.close();
      this.hud.showToast('ABOARD — press E to alight at a station', 2.2);
      return { ok: true, message: '' };
    }
    if (key.startsWith('subway_')) {
      const subs = (this.world.locations || []).filter((l) => l.kind === 'subwayEntrance');
      const dest = subs[Number(key.slice('subway_'.length))];
      if (!dest || dest === loc) return { ok: false, message: 'No such subway line.' };
      if (!spend(5)) return { ok: false, message: 'Not enough cash.' };
      this.locationPanel.close();
      this._teleportPlayer(dest.x, dest.y);
      this.progression.recordActivity('subway');
      this._gainXp(10, 'SUBWAY RIDE');
      return { ok: true, message: '' };
    }
    if (key === 'patrol_start') return this._startPatrol();
    if (key === 'pay_fines') {
      const price = Math.max(0, this.wanted.level) * 150;
      if (!price) return { ok: false, message: 'No fines outstanding.' };
      if (!spend(price)) return { ok: false, message: 'Not enough cash.' };
      this.wanted.clear();
      this.npcEventLog?.log('paid a fine at the police station', this.elapsed || 0);
      this.progression.counters.finesPaid++;
      this._gainXp(10);
      return { ok: true, message: `Fines paid ($${price}). Record cleared.` };
    }
    if (key.startsWith('save_slot_')) {
      const n = Number(key.slice('save_slot_'.length));
      const res = this._saveGameProgress(n);
      return res?.ok
        ? { ok: true, message: `Saved to Slot ${n} (progress, vehicles, missions).` }
        : { ok: false, message: 'Save failed — storage full?' };
    }
    if (key.startsWith('load_slot_')) {
      const n = Number(key.slice('load_slot_'.length));
      return this._loadSlot(n)
        ? { ok: true, message: `Loaded Slot ${n}.` }
        : { ok: false, message: `Slot ${n} is empty or corrupted.` };
    }
    if (key === 'save_game') {
      const res = this._saveGameProgress();
      return res?.ok ? { ok: true, message: 'Progress saved.' } : { ok: false, message: 'Save failed.' };
    }
    return { ok: false, message: action && action.disabled ? 'Unavailable right now.' : '' };
  }

  /** Phase A3: snapshot for buildNpcContext (kept tiny for the server). */
  _buildNpcContext() {
    const focal = this.controller?.focal || this.player;
    const onFoot = !!this.controller?.onFoot;
    const loc = this.world.locationAtPixel(focal.x, focal.y);
    const vehicle = this.controller?.possessed || this.player;
    return buildNpcContext({
      hour: this.traffic?.clock ? this.traffic.clock.hour : 12,
      weatherKind: this._weatherState?.kind || 'clear',
      districtName: loc?.name || 'the city',
      wantedLevel: this.wanted?.level || 0,
      cash: this.economy?.cash || 0,
      onFoot,
      vehicleName: vehicleName(vehicle),
      vehicleDamage: this.playerDamage || 0,
      events: this.npcEventLog ? this.npcEventLog.recent() : [],
      nowSec: this.elapsed || 0,
    });
  }

  /** Phase A3: per-frame proximity/reaction tick (no-op when idle far away). */
  _updateNpcInteraction() {
    if (!this.npcInteraction || !this.controller) return;
    const focal = this.controller.focal;
    // Phase A4: tick mood (context overrides + decay) for nearby mains
    // and mirror it onto the ped for behaviour + the emote bubble.
    if (this.moodSystem && this.pedestrians) {
      const ctxNow = this._buildNpcContext();
      for (const ped of this.pedestrians.active) {
        if (!ped.isMainNpc) continue;
        if (Math.hypot(ped.x - focal.x, ped.y - focal.y) > 420) continue;
        ped.aiMood = this.moodSystem.tick(ped.npcId, ped.mainProfile, ctxNow, this.elapsed || 0);
      }
    }
    const onFoot = !!this.controller.onFoot;
    this.npcInteraction.update({
      playerX: focal.x,
      playerY: focal.y,
      onFoot,
      speed: onFoot ? (this.controller.character?.speed || 0) : Math.abs(this.player.speed || 0),
      peds: this.pedestrians.active,
      context: this._buildNpcContext(),
    });
  }

  /** Phase A5: hold-to-talk start (panel MIC button or hold [V]). */
  _onNpcMicStart() {
    if (!this.npcVoice?.inputSupported || this.settings.npcVoiceInput === false) return;
    if (this.npcPanel && !this.npcPanel.isInputOpen) this.npcPanel.openInput();
    this.npcPanel?.micBtn?.classList.add('listening');
    this.npcSounds?.playMicStart();
    this.npcVoice.startListening();
  }

  /** Phase A5: hold-to-talk release — recognition end delivers the transcript. */
  _onNpcMicEnd() {
    this.npcPanel?.micBtn?.classList.remove('listening');
    this.npcSounds?.playMicStop();
    this.npcVoice?.stopListening();
  }

  _refreshNpcKeyHint() {
    const codes = this.input?.bindings?.npcRespond || [];
    const label = codes[0] ? codes[0].replace(/^Key/, '').replace(/^Digit/, '') : 'G';
    this.npcPanel?.setKeyHint(label);
  }

  _saveGameProgress(slot) {
    const ownRec = this.storage.ownRecord();
    const data = {
      cash: this.economy.cash,
      playerPos: { x: this.player.x, y: this.player.y, angle: this.player.angle },
      // Legacy top-level mirrors now sourced from the own-car record.
      engineLevel: ownRec.upgrades.engine,
      tireLevel: ownRec.upgrades.tires,
      customColor: ownRec.customColor || null,
      fuel: ownRec.fuel,
      storage: this.storage.serialize(),
      missions: this.missions.serialize ? this.missions.serialize() : null,
      economy: this.economy.serialize(),
      progression: this.progression.serialize(),
      collectibles: this.collectibles.serialize(),
      worldEvents: this.worldEvents.serialize(),
      npcAi: this.npcMemory ? this.npcMemory.serialize() : null, // Phase A2
      bestLapMs: this.race?.bestLapMs ?? null,
      muted: this.settings.muted,
    };
    const targetSlot = slot || this.settings.activeSlot;
    const res = this.saveManager.saveSlot(targetSlot, data);
    if (res.ok) {
      this._saveData = data;
      this.saveManager.saveSettings({ activeSlot: targetSlot });
      this.settings = this.saveManager.settings;
      this._tutorialFlags.saved = true;
    }
    return res;
  }

  /** Phase 7: vehicle lists for the interaction finder + character blockers. */
  _interactionCtx() {
    const civilian = this.traffic ? this.traffic.vehicles : [];
    const police = this.police ? this.police.vehicles : [];
    const military = this.responseDirector ? this.responseDirector.militaryGroundVehicles : [];
    const ownAdapter = {
      x: this.player.x, y: this.player.y, angle: this.player.angle,
      halfWidth: 12, halfLength: 23, speed: this.player.speed,
    };
    const buses = this.buses ? this.buses.vehicles : [];
    return {
      enterableVehicles: [
        ...civilian.filter((v) => !(v.type && v.type.isPolice) && (v.damage || 0) < 100),
        ...buses.filter((v) => (v.damage || 0) < 100 && !v.playerControlled),
      ],
      lockedVehicles: [...police, ...military],
      wreckVehicles: this.incidents ? this.incidents.vehicles : [],
      blockers: [ownAdapter, ...civilian, ...buses, ...police, ...military, ...(this.incidents ? this.incidents.vehicles : [])],
    };
  }

  toggleSound() {
    const muted = !this.audio.muted;
    this.audio.setMuted(muted);
    this.ambient.setMuted(muted);
    this.radio.setMuted(muted);
    this.saveManager.saveSettings({ muted });
    this.settings = this.saveManager.settings;
    this._saveData = storeSave({ muted }); // legacy mirror for older readers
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
      if (this.shop.isOpen) { this.shop.close(); return; } // Phase 7: Esc leaves shop first
      if (this.locationPanel.isOpen) { this.locationPanel.close(); return; } // Phase 8: Esc leaves location first
      this.setPaused(!this.paused);
      return;
    }
    if (this.paused) return;
    if (this.input.wasPressed('npcRespond')) this.npcInteraction?.requestRespond(); // Phase A3 [G]
    if (this.input.wasPressed('npcTalk') && this.npcPanel?.isOpen && !this.npcPanel.isInputOpen) {
      if (this.npcInteraction?.requestRespond()) this._onNpcMicStart(); // Phase A5 [V] from hint state
    }
    if (this.input.wasPressed('radio')) this._cycleRadio();
    if (this.input.wasPressed('race')) {
      if (this.controller.onFoot) this.hud.showToast('ENTER A VEHICLE FOR TIME TRIAL', 1.6);
      else this.race.toggle(this.player);
    }
    if (this.input.wasPressed('reset')) {
      if (this.controller.onFoot) {
        this.controller.resetOnFootToVehicle();
        this.camera.snapTo(this.controller.focal);
        this.hud.showToast('BACK TO YOUR CAR');
      } else {
        this.player.reset();
        this.camera.snapTo(this.controller.focal);
        this.effects.reset();
        this.hud.showToast('CAR RESET TO SPAWN');
      }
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
        phase7: {
          ...this.controller.getState(),
          shopOpen: this.shop.isOpen,
          cash: this.economy.cash,
        },
        phase14: {
          slots: [1, 2, 3].map((n) => this.saveManager.slotInfo(n)),
          activeSlot: this.settings.activeSlot,
          settings: this.settings,
          tutorial: { active: this.tutorial.active, index: this.tutorial.index, done: this.tutorial.done },
          radio: this.radio.stationLabel(),
          dprCap: this._effectiveDprCap ? this._effectiveDprCap() : 2,
        },
        phase13: {
          active: this.worldEvents.getState(),
          stats: this.worldEvents.stats,
        },
        phase11: {
          weather: this._weatherState,
          lighting: lightingAt(this.traffic.clock ? this.traffic.clock.hour : 12),
          hour: this.traffic.clock ? Math.round(this.traffic.clock.hour * 10) / 10 : 12,
        },
        phase12: {
          economy: this.economy.serialize(),
          progression: { level: this.progression.level, title: this.progression.title, xp: this.progression.xp, progress: Math.round(this.progression.levelProgress * 100) / 100, achievements: [...this.progression.achievements] },
          collectibles: { found: this.collectibles.collected.size, total: this.collectibles.points.length },
          districtsVisited: [...this.progression.districtsVisited],
        },
        phase9: {
          active: this.missions.active ? { category: this.missions.active.category, title: this.missions.active.title, objective: this.missions.active.objectives[this.missions.active.objectiveIndex]?.label || this.missions.active.delegate || null } : null,
          storyChapter: this.missions.storyChapter,
          storyDone: this.missions.storyDone,
          stats: this.missions.stats,
          generator: this.missions.generator.stats,
        },
        phase8: {
          locations: (this.world.locations || []).map((l) => ({ kind: l.kind, name: l.name })),
          locationCounts: (this.world.locations || []).reduce((m, l) => ({ ...m, [l.kind]: (m[l.kind] || 0) + 1 }), {}),
          fuel: Math.round(this.player.fuel),
          engineLevel: this.player.engineLevel,
          tireLevel: this.player.tireLevel,
          customColor: this.player.customColor,
          stamina: Math.round(this.controller.character.stamina),
          storage: this.storage.records.map((r) => ({ id: r.id, label: r.label, plate: r.plate, vin: r.vin, kind: r.kind, damage: Math.round(r.damage || 0), fuel: Math.round(r.fuel || 0), upgrades: r.upgrades, odometer: Math.round(r.odometer || 0), active: r.id === this.storage.activeId })),
          patrol: { active: this.patrol.active, remaining: this.patrol.remaining },
          preview: this._previewVehicle ? this._previewVehicle.typeId : null,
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
        const px = (tx + 0.5) * ts;
        const py = (ty + 0.5) * ts;
        this.player.placeAt(px, py, angle);
        if (this.controller.possessed) this.controller.syncPossessed();
        // Keep the character with the car so on-foot teleports stay sane.
        this.controller.character.placeAt(px, py + 40, angle);
        this.camera.snapTo(this.controller.focal);
        this.effects.reset();
      },
      // Phase 7 test/debug hooks: force mode transitions without keys.
      exitVehicle: () => this.controller.exitVehicle(),
      enterVehicle: () => {
        const p = this.controller.prompt;
        return p ? this.controller.interact(p) : false;
      },
    };
  }
}
