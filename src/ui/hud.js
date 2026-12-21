import { formatLapTime } from '../gameplay/raceManager.js';
import { CONFIG } from '../core/config.js';

/**
 * HUD controller: location chip, district banner, speedometer, minimap, FPS
 * readout and transient toasts. All DOM lookups happen once in the constructor.
 */
const SPEED_FACTOR = 0.31; // px/s -> km/h for the speedometer readout
const BANNER_DURATION = 2.4;
const BANNER_KEYS = new Set([
  'downtown',
  'residential',
  'industrial',
  'entertainment',
  'park',
  'beach',
  'docks',
  'strip',
  'waterfront',
]);

export class HUD {
  constructor(world) {
    this.world = world;
    this.locationName = document.getElementById('location-name');
    this.locationSub = document.getElementById('location-sub');
    this.locationDot = document.getElementById('location-dot');
    this.banner = document.getElementById('district-banner');
    this.bannerName = document.getElementById('district-banner-name');
    this.bannerKicker = document.getElementById('district-banner-kicker');
    this.speedNumber = document.getElementById('speed-number');
    this.speedFill = document.getElementById('speed-fill');
    this.gearValue = document.getElementById('gear-value');
    this.raceCard = document.getElementById('race-card');
    this.raceStatus = document.getElementById('race-status');
    this.raceTimer = document.getElementById('race-timer');
    this.raceBest = document.getElementById('race-best');
    this.raceCountdown = document.getElementById('race-countdown');
    this.driftFlag = document.getElementById('drift-flag');
    this.fpsCounter = document.getElementById('fps-counter');
    this.toast = document.getElementById('toast');
    this.interactPrompt = document.getElementById('interact-prompt'); // Phase 7
    this.weatherChip = document.getElementById('weather-chip'); // Phase 11
    this.aiStatus = document.getElementById('ai-status'); // Phase A3: AI mode indicator
    this.tutorialCard = document.getElementById('tutorial-card'); // Phase 15
    this.tutorialText = document.getElementById('tutorial-text');
    this.wantedStars = document.getElementById('wanted-stars');
    this.cashValue = document.getElementById('cash-value');
    this.missionCard = document.getElementById('mission-card');
    this.missionStatus = document.getElementById('mission-status');
    this.missionTimer = document.getElementById('mission-timer');
    this.missionReward = document.getElementById('mission-reward');
    this.nitroFill = document.getElementById('nitro-fill');
    this.levelValue = document.getElementById('level-value'); // Phase 12
    this.xpFill = document.getElementById('xp-fill');
    this.fuelFill = document.getElementById('fuel-fill'); // Phase 8
    this.fuelLine = document.getElementById('fuel-line');
    this.staminaFill = document.getElementById('stamina-fill');
    this.staminaLine = document.getElementById('stamina-line');
    this.minimap = document.getElementById('minimap');
    // Backing store MUST match world size (1px per tile, like the base
    // canvas). It was left at the HTML default 208x148, so the 320x224
    // world was cropped to its northwest corner and blips east/south of
    // the city fell off-canvas. CSS scales it down to the card size.
    if (this.minimap) {
      this.minimap.width = world.width;
      this.minimap.height = world.height;
    }
    this.mmCtx = this.minimap && typeof this.minimap.getContext === 'function'
      ? this.minimap.getContext('2d') : null;

    this.minimapBase = world.minimap;
    if (this.mmCtx) {
      this.mmCtx.imageSmoothingEnabled = false;
    }

    // Menu map overviews (main + pause): static full-city render from the
    // same base canvas, with a spawn marker.
    for (const id of ['menu-map', 'pause-map']) {
      const c = document.getElementById(id);
      if (!c || !this.minimapBase || typeof c.getContext !== 'function') continue;
      c.width = world.width;
      c.height = world.height;
      const cx = c.getContext('2d');
      cx.imageSmoothingEnabled = false;
      cx.drawImage(this.minimapBase, 0, 0);
      const sx = Math.round(world.spawn.x / world.tileSize);
      const sy = Math.round(world.spawn.y / world.tileSize);
      cx.fillStyle = '#ffe28a';
      cx.fillRect(sx - 1, sy - 1, 3, 3);
      cx.strokeStyle = '#1a1f24';
      cx.lineWidth = 1;
      cx.strokeRect(sx - 1.5, sy - 1.5, 3, 3);
    }

    this.lastLocationKey = null;
    this.bannerTimer = 0;
    this.toastTimer = 0;
    this.displaySpeed = -1;
    this.displayGear = '';
    this.driftActive = false;
    this.fpsAccum = 0;
    this.fpsFrames = 0;
    this.fpsValue = 0;
    this.time = 0;

    this._updateLocation(world.locationAtPixel(world.spawn.x, world.spawn.y), true);
  }

  update(dt, { player, camera, fps, showFps, wanted = null, economy = null, mission = null, missionMarker = null, policeVehicles = [], airVehicles = [], race = null, progression = null, score = null, transit = null, mainNpcs = null, aiStatus = null }) {
    this.time += dt;

    this._updateLocation(
      this.world.locationAtPixel(player.x, player.y),
      false,
    );
    this._updateSpeed(player);
    this._updateNitro(player);
    this._updateFuelStamina(player);
    this._updateDrift(player);
    this._updateWanted(wanted);
    this._updateCash(economy);
    this._updateLevel(progression, score);
    this._updateMission(mission);
    this._updateRace(race);
    this._updateMinimap(player, camera, dt, missionMarker, policeVehicles, airVehicles, transit, mainNpcs);

    this.bannerTimer = Math.max(0, this.bannerTimer - dt);
    if (this.bannerTimer === 0 && this.banner.classList.contains('visible')) {
      this.banner.classList.remove('visible');
    }

    if (this.toastTimer > 0) {
      this.toastTimer -= dt;
      if (this.toastTimer <= 0) this.toast.classList.remove('show');
    }

    this._updateFps(dt, fps, showFps);
    this._updateAiStatus(aiStatus);
  }

  _updateLocation(location, force) {
    if (!location) return;
    if (!force && location.key === this.lastLocationKey) return;
    const changed = this.lastLocationKey !== null && this.lastLocationKey !== location.key;
    this.lastLocationKey = location.key;

    if (this.locationName) this.locationName.textContent = location.name;
    if (this.locationSub) this.locationSub.textContent = location.sub;
    if (this.locationDot) {
      this.locationDot.style.background = location.color;
      this.locationDot.style.color = location.color;
    }

    if ((force || changed) && BANNER_KEYS.has(location.key)) {
      this._showBanner(location.name);
    }
  }

  _showBanner(name) {
    if (!this.banner || !this.bannerName) return;
    this.bannerName.textContent = name;
    if (this.bannerKicker) {
      this.bannerKicker.textContent =
        name === 'Sunset Beach' || name === 'The Waterfront'
          ? 'COASTAL ROAD'
          : 'NOW ENTERING';
    }
    this.banner.classList.add('visible');
    this.bannerTimer = BANNER_DURATION;
  }

  _updateSpeed(player) {
    // On foot the px/s -> km/h car factor would show a 59 km/h sprint;
    // a running human tops out near 12 km/h in this scale.
    const factor = player.isPlayerCharacter ? 0.062 : SPEED_FACTOR;
    const kmh = Math.round(Math.abs(player.speed) * factor);
    if (kmh !== this.displaySpeed) {
      this.displaySpeed = kmh;
      if (this.speedNumber) {
        this.speedNumber.textContent = String(kmh);
        // Visual shift with speed: number turns hot near the top end.
        this.speedNumber.style.color = kmh >= 100 ? '#ff7a66' : kmh >= 90 ? '#ffd23c' : '';
      }
    }
    // Speed bar: fill fraction + colour ramp green -> amber -> red.
    // Full bar = the player's top speed cap (100 km/h), not an arbitrary 600.
    if (this.speedFill) {
      const maxSpeedPx = CONFIG.physics.engine.hardMaxSpeed ?? 600;
      const frac = Math.max(0, Math.min(1, Math.abs(player.speed) / maxSpeedPx));
      const pct = Math.round(frac * 100);
      if (pct !== this._displaySpeedPct) {
        this._displaySpeedPct = pct;
        this.speedFill.style.width = `${pct}%`;
        this.speedFill.style.background = frac < 0.5 ? '#7ee08a' : frac < 0.82 ? '#ffd23c' : '#ff7a66';
      }
    }
    const gear = player.isPlayerCharacter
      ? (player.running ? 'RUN' : player.speed > 4 ? 'WALK' : 'FOOT')
      : player.speed < -2 ? 'R' : player.speed > 2 ? 'D' : 'N';
    if (gear !== this.displayGear) {
      this.displayGear = gear;
      if (this.gearValue) {
        this.gearValue.textContent = gear;
        this.gearValue.style.background =
          gear === 'R' ? '#e8654f' : gear === 'N' ? '#8d938d' : '#f0b34c';
      }
    }
  }

  /** Phase 8: fuel gauge (driving) / stamina bar (on foot). */
  _updateFuelStamina(player) {
    const onFoot = !!player.isPlayerCharacter;
    if (this.staminaLine) this.staminaLine.hidden = !onFoot;
    if (this.fuelLine) this.fuelLine.hidden = onFoot;
    if (onFoot) {
      if (this.staminaFill) {
        const frac = Math.max(0, Math.min(1, (player.stamina ?? 100) / 100));
        this.staminaFill.style.width = `${Math.round(frac * 100)}%`;
        this.staminaFill.style.background = frac < 0.25 ? '#ff7a66' : frac < 0.5 ? '#ffd23c' : '#7ee08a';
      }
    } else if (this.fuelFill && typeof player.fuelFraction === 'number') {
      const frac = Math.max(0, Math.min(1, player.fuelFraction));
      this.fuelFill.style.width = `${Math.round(frac * 100)}%`;
      this.fuelFill.style.background = frac < 0.12 ? '#ff5a4c' : frac < 0.3 ? '#ffd23c' : '#f0b34c';
    }
  }

  _updateNitro(player) {
    if (!this.nitroFill) return;
    const frac = typeof player.nitroFraction === 'number' ? player.nitroFraction : 0;
    this.nitroFill.style.width = `${Math.round(frac * 100)}%`;
    this.nitroFill.classList.toggle('active', !!player.nitroActive);
  }

  _updateDrift(player) {
    if (!this.driftFlag) return;
    const active = !!player.drifting;
    if (active === this.driftActive) return;
    this.driftActive = active;
    this.driftFlag.classList.toggle('on', active);
  }

  _updateWanted(wanted) {
    if (!this.wantedStars || !wanted) return;
    const level = wanted.level || 0;
    if (level === this._displayWanted) return;
    this._displayWanted = level;
    this.wantedStars.textContent = '★'.repeat(level) + '☆'.repeat(Math.max(0, 5 - level));
    this.wantedStars.style.color =
      level === 0 ? '#8d938d' : level === 1 ? '#ffd75e' : level === 2 ? '#f0a24c' : level === 3 ? '#f07a4c' : '#ff5a4c';
  }

  /** Phase 12: level + XP bar. Classic Expansion appends the hybrid score. */
  _updateLevel(progression, score = null) {
    if (!progression) return;
    const label = `LV ${progression.level} · ${progression.title}`
      + (Number.isFinite(score) ? ` · ${Math.round(score).toLocaleString('en-US')} PTS` : '');
    if (this.levelValue && this.levelValue.textContent !== label) this.levelValue.textContent = label;
    if (this.xpFill) this.xpFill.style.width = `${Math.round(progression.levelProgress * 100)}%`;
  }

  _updateCash(economy) {
    if (!this.cashValue || !economy) return;
    const text = economy.formatted();
    if (text !== this._displayCash) {
      this._displayCash = text;
      this.cashValue.textContent = text;
    }
  }

  _updateMission(mission) {
    if (!this.missionCard) return;
    if (!mission) {
      if (!this.missionCard.hidden) this.missionCard.hidden = true;
      this._missionKey = null;
      return;
    }
    this.missionCard.hidden = false;
    if (this.missionStatus) this.missionStatus.textContent = mission.description || '';
    if (this.missionTimer) {
      if (mission.timeLeft == null) {
        this.missionTimer.textContent = '';
        this.missionTimer.classList.remove('urgent');
      } else {
        const s = Math.max(0, Math.ceil(mission.timeLeft));
        this.missionTimer.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
        this.missionTimer.classList.toggle('urgent', s <= 10);
      }
    }
    if (this.missionReward) {
      this.missionReward.textContent = mission.reward > 0 ? `$${mission.reward.toLocaleString('en-US')}` : '';
    }
  }

  _updateRace(race) {
    // Big centre countdown (3-2-1 during the countdown phase).
    if (this.raceCountdown) {
      const cd = race && race.phase === 'countdown' ? String(race.countdown) : '';
      if (cd !== this._displayCountdown) {
        this._displayCountdown = cd;
        this.raceCountdown.textContent = cd;
      }
    }
    if (!this.raceCard) return;
    if (!race || race.phase === 'idle') {
      if (!this.raceCard.hidden) this.raceCard.hidden = true;
      return;
    }
    this.raceCard.hidden = false;
    if (this.raceStatus) {
      this.raceStatus.textContent =
        race.phase === 'countdown'
          ? 'GET READY…'
          : race.phase === 'finished'
            ? `FINISHED ${formatLapTime(race.lapTimeMs)}${race.newBest ? ' — NEW BEST!' : ''}`
            : `CHECKPOINT ${Math.min(race.checkpointIndex + 1, race.checkpointCount)} / ${race.checkpointCount}`;
    }
    if (this.raceTimer) this.raceTimer.textContent = formatLapTime(race.lapTimeMs);
    if (this.raceBest) this.raceBest.textContent = `BEST ${formatLapTime(race.bestLapMs)}`;
  }

  _updateMinimap(player, camera, dt, missionMarker = null, policeVehicles = [], airVehicles = [], transit = null, mainNpcs = null) {
    if (!this.mmCtx) return;
    const ctx = this.mmCtx;
    const ts = this.world.tileSize;
    const w = this.world.width;
    const h = this.world.height;

    ctx.clearRect(0, 0, w, h);
    if (this.minimapBase) ctx.drawImage(this.minimapBase, 0, 0);

    // Current viewport rectangle.
    const view = camera.view;
    ctx.strokeStyle = 'rgba(245, 245, 232, 0.32)';
    ctx.lineWidth = 1;
    ctx.strokeRect(
      Math.max(0, view.left / ts),
      Math.max(0, view.top / ts),
      Math.min(w, view.w / ts),
      Math.min(h, view.h / ts),
    );

    const px = player.x / ts;
    const py = player.y / ts;

    // Pulsing player blip.
    const pulse = 1 + Math.sin(this.time * 4.2) * 0.35;
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(player.angle);
    ctx.fillStyle = 'rgba(255, 226, 138, 0.22)';
    ctx.beginPath();
    ctx.arc(0, 0, 3.4 * pulse, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#ffe28a';
    ctx.fillRect(-1, -1.5, 2, 3);
    ctx.fillStyle = '#1a1f24';
    ctx.fillRect(-1, -3.2, 2, 2);
    ctx.restore();

    // Phase 8 functional-location blips (gas/garage/hospital/dealer/safe).
    const LOC_COLOURS = { gas: '#ffd23c', garage: '#5aa8ff', hospital: '#ff6b81', dealership: '#c792ff', safehouse: '#7ee08a', busStop: '#4fd78a', railStation: '#f2f2f2', subwayEntrance: '#39d5ff' };
    for (const loc of this.world.locations || []) {
      const colour = LOC_COLOURS[loc.kind];
      if (!colour) continue;
      ctx.fillStyle = colour;
      ctx.fillRect(loc.x / ts - 0.7, loc.y / ts - 0.7, 1.6, 1.6);
    }

    // Classic Expansion transit: bus blips (blue) + train blips (white bars).
    // (The rail line itself is repainted into the minimap base.)
    if (transit) {
      ctx.fillStyle = '#5aa8ff';
      for (const b of transit.buses || []) ctx.fillRect(b.x / ts - 0.8, b.y / ts - 0.8, 1.8, 1.8);
      ctx.fillStyle = '#ffffff';
      for (const t of transit.trains || []) ctx.fillRect(t.x / ts - 3, t.y / ts - 0.6, 6, 1.3);
    }

    // Mission marker blip (green = pickup, amber = dropoff).
    if (missionMarker) {
      const mx = missionMarker.x / ts;
      const my = missionMarker.y / ts;
      const mr = 2.6 + Math.sin(this.time * 5) * 0.9;
      const markerColor =
        missionMarker.phase === 'pickup' ? '#7ee08a'
        : missionMarker.phase === 'checkpoint' ? '#39d5ff'
        : '#ffb04c';
      ctx.strokeStyle = markerColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = markerColor;
      ctx.fillRect(mx - 1, my - 1, 2, 2);
    }

    // Phase A1: named main-NPC markers (steady gold squares, pulsing).
    if (mainNpcs) {
      const mr = 1.6 + Math.sin(this.time * 4) * 0.5;
      ctx.fillStyle = '#ffd64a';
      ctx.strokeStyle = 'rgba(20,22,26,0.8)';
      ctx.lineWidth = 0.6;
      for (const n of mainNpcs) {
        const nx = n.x / ts, ny = n.y / ts;
        ctx.fillRect(nx - mr, ny - mr, mr * 2, mr * 2);
        ctx.strokeRect(nx - mr, ny - mr, mr * 2, mr * 2);
      }
    }

    // Police blips (flashing red/blue).
    const flash = Math.floor(this.time * 3) % 2 === 0;
    ctx.fillStyle = flash ? '#ff5a4c' : '#5aa8ff';
    for (const pv of policeVehicles) {
      ctx.fillRect(pv.x / ts - 1, pv.y / ts - 1, 2, 2);
    }

    // Aircraft blips (small hollow diamonds, white).
    ctx.strokeStyle = 'rgba(226, 238, 248, 0.75)';
    ctx.lineWidth = 0.8;
    for (const av of airVehicles) {
      const ax = av.x / ts;
      const ay = av.y / ts;
      ctx.beginPath();
      ctx.moveTo(ax, ay - 1.6);
      ctx.lineTo(ax + 1.6, ay);
      ctx.lineTo(ax, ay + 1.6);
      ctx.lineTo(ax - 1.6, ay);
      ctx.closePath();
      ctx.stroke();
    }
  }

  _updateFps(dt, fps, showFps) {
    this.fpsAccum += dt;
    this.fpsFrames++;
    if (this.fpsAccum >= 0.25) {
      this.fpsValue = Math.round(this.fpsFrames / this.fpsAccum);
      this.fpsAccum = 0;
      this.fpsFrames = 0;
      if (showFps && this.fpsCounter) {
        this.fpsCounter.textContent = `${this.fpsValue} FPS · ${Math.round(fps || 0)} ms`;
      }
    }
    if (!this.fpsCounter) return;
    if (showFps) {
      this.fpsCounter.hidden = false;
    } else {
      this.fpsCounter.hidden = true;
    }
  }

  /** Phase 11 weather chip ("RAIN 18°"). Cached to avoid DOM churn. */
  setWeatherLabel(text) {
    if (!this.weatherChip) return;
    if (!text) { this.weatherChip.hidden = true; return; }
    if (this.weatherChip.textContent !== text) this.weatherChip.textContent = text;
    this.weatherChip.hidden = false;
  }

  /** Phase A3: AI mode chip ("AI LIVE", "AI MOCK", "AI FALLBACK"). */
  _updateAiStatus(label) {
    if (!this.aiStatus) return;
    if (!label) { this.aiStatus.hidden = true; return; }
    if (this.aiStatus.textContent !== label) this.aiStatus.textContent = label;
    this.aiStatus.hidden = false;
  }

  /** Phase 15 tutorial hint card. */
  setTutorial(text) {
    if (!this.tutorialCard) return;
    if (!text) { this.tutorialCard.hidden = true; return; }
    if (this.tutorialText && this.tutorialText.textContent !== text) this.tutorialText.textContent = text;
    this.tutorialCard.hidden = false;
  }

  /** Phase 7 interaction prompt ("[E] Enter Sedan · KXQ-427"). */
  setInteractPrompt(text) {
    if (!this.interactPrompt) return;
    if (!text) {
      if (!this.interactPrompt.hidden) this.interactPrompt.hidden = true;
      return;
    }
    const label = `[E] ${text}`;
    if (this.interactPrompt.textContent !== label) this.interactPrompt.textContent = label;
    if (this.interactPrompt.hidden) this.interactPrompt.hidden = false;
  }

  showToast(text, duration = 1.6) {
    if (!this.toast) return;
    this.toast.textContent = text;
    this.toast.classList.add('show');
    this.toastTimer = duration;
  }

  setLoadingProgress(progress, label) {
    const bar = document.getElementById('loading-bar');
    const status = document.getElementById('loading-status');
    if (bar) bar.style.width = `${Math.round(progress * 100)}%`;
    if (status && label) status.textContent = `Loading ${label}…`;
  }
}
