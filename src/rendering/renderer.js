import { TileType, Zone } from '../world/tileTypes.js';
import { BEACH_START_Y } from '../world/districts.js';
import { TileFactory } from './tileFactory.js';
import { BuildingRenderer } from './buildingRenderer.js';
import { PropSprites } from './propSprites.js';
import { signalHeadPoint } from '../traffic/LaneFollowing.js';

/**
 * Canvas 2D renderer. Draws the cached ground layer, road markings, buildings,
 * and a y-sorted pass of props + the player car. All coordinates passed to the
 * canvas are in CSS pixels; the device-pixel-ratio transform is applied here.
 */
export class Renderer {
  constructor(canvas, world, assets) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    this.world = world;
    this.assets = assets;
    this.tiles = new TileFactory(assets, world);
    this.buildings = new BuildingRenderer(this.tiles);
    this.props = new PropSprites(assets);
    this.dpr = 1;
    this.width = 1;
    this.height = 1;
    this._carImage = this.props.getPlayerCar();
    this._sortBuffer = [];
    this._drawCount = 0;
    // Phase 11 weather rendering state (drops are viewport-normalized).
    this._weather = null;
    this._lighting = { night: 0, dawn: 0, dusk: 0 };
    this._rainDrops = Array.from({ length: 170 }, () => ({
      x: Math.random(), y: Math.random(), len: 0.02 + Math.random() * 0.03, speed: 0.7 + Math.random() * 0.7,
    }));
    this._fogSprite = null;
    this._lampGlowSprite = null; // Classic Expansion: cached night-glow sprite (no per-lamp gradients)
  }

  resize(width, height, dpr) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    // Snap DPR to an integer. Fractional display scaling (125%/150% in
    // Windows) puts every tile's destination rect on fractional device
    // pixels: with smoothing off, neighbouring tiles then sample edge
    // texels unevenly — seam tearing/flicker between tiles while moving.
    // Integer backing + the canvas's CSS `image-rendering: pixelated`
    // upscale has no seams (browser nearest-scales one whole bitmap).
    this.dpr = Math.max(1, Math.min(2, Math.round(dpr || 1)));
    this.canvas.width = Math.floor(this.width * this.dpr);
    this.canvas.height = Math.floor(this.height * this.dpr);
    this.ctx.imageSmoothingEnabled = false;
  }

  render(state) {
    const { camera, player, traffic, time, effects, missionMarker, airTraffic, trafficLights, pedestrians, playerDamage, playerVehicle = null, character = null, weather = null, lighting = null, collectibles = [], trains = null } = state;
    this._weather = weather; // Phase 11
    this._lighting = lighting || { night: 0, dawn: 0, dusk: 0 };
    this._playerVehicle = playerVehicle; // Phase 7: TrafficVehicle being driven, or null (own car)
    this._playerDamage = playerDamage || 0;
    const ctx = this.ctx;
    const view = camera.view;
    const offsetX = camera.offsetX;
    const offsetY = camera.offsetY;
    const width = this.width;
    const height = this.height;

    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';

    // Backdrop visible only if the viewport is larger than the city.
    // Sand/water toned (matches the canvas CSS background) so no bright
    // clear colour can peek through at curved shoreline edges.
    ctx.fillStyle = '#1a2b35';
    ctx.fillRect(0, 0, width, height);

    this._drawGround(ctx, view, offsetX, offsetY, time);
    this._drawShoreFoam(ctx, view, offsetX, offsetY, time);
    this._drawWaterShimmer(ctx, view, offsetX, offsetY, time);
    this._drawWetRoads(ctx, view, offsetX, offsetY); // Phase 11 wet-road sheen
    this._drawCollectibles(ctx, view, offsetX, offsetY, time, collectibles); // Phase 12 stashes
    this._drawParkingLots(ctx, view, offsetX, offsetY);
    this._drawRoadMarkings(ctx, view, offsetX, offsetY);
    if (effects) effects.drawSkidMarks(ctx, offsetX, offsetY, view);
    this._drawBuildings(ctx, view, offsetX, offsetY);
    if (trains && trains.length) this._drawTrains(ctx, view, offsetX, offsetY, trains); // Classic Expansion rail
    this._drawPropsAndCar(ctx, view, offsetX, offsetY, player, traffic, pedestrians || [], character);
    if (trafficLights) this._drawTrafficLights(ctx, view, offsetX, offsetY, trafficLights);
    this._drawIncidentCones(ctx, view, offsetX, offsetY);
    if (effects) effects.drawSmoke(ctx, offsetX, offsetY, view);
    if (missionMarker) this._drawMissionMarker(ctx, offsetX, offsetY, time, missionMarker);
    if (airTraffic && airTraffic.length) {
      this._drawAirTraffic(ctx, offsetX, offsetY, time, airTraffic);
    }
    this._drawWeather(ctx, time); // Phase 11 rain/fog/thunder over the world
  }

  /** Phase 11: rain-darkened road sheen + sky reflections. */
  _drawWetRoads(ctx, view, offsetX, offsetY) {
    const wet = this._weather?.wetness || 0;
    if (wet < 0.04) return;
    const ts = this.world.tileSize;
    const startX = Math.max(0, Math.floor(view.left / ts));
    const endX = Math.min(this.world.width - 1, Math.floor(view.right / ts));
    const startY = Math.max(0, Math.floor(view.top / ts));
    const endY = Math.min(this.world.height - 1, Math.floor(view.bottom / ts));
    ctx.fillStyle = `rgba(10,16,24,${(0.22 * wet).toFixed(3)})`;
    for (let ty = startY; ty <= endY; ty += 2) {
      for (let tx = startX; tx <= endX; tx += 2) {
        if (this.world.tileAt(tx, ty) !== 3) continue; // ROAD
        ctx.fillRect(tx * ts - offsetX, ty * ts - offsetY, ts, ts);
      }
    }
    // Sky-reflection streaks, pseudo-random per tile.
    ctx.fillStyle = `rgba(190,225,255,${(0.13 * wet).toFixed(3)})`;
    for (let ty = startY; ty <= endY; ty++) {
      for (let tx = startX; tx <= endX; tx++) {
        if (this.world.tileAt(tx, ty) !== 3) continue;
        const hsh = ((tx * 73856093) ^ (ty * 19349663)) >>> 0;
        if (hsh % 3 !== 0) continue;
        const sx = tx * ts - offsetX + (hsh % 24);
        const sy = ty * ts - offsetY + ((hsh >> 3) % 26);
        ctx.fillRect(sx, sy, 10 + (hsh % 14), 2);
      }
    }
  }

  /**
   * Phase 12 collectibles: hidden cash stashes. Classic Expansion draws
   * the sliced spinning-coin sheet (8 frames, 56px cells) when available,
   * falling back to the original procedural gold box.
   */
  _drawCollectibles(ctx, view, offsetX, offsetY, time, items) {
    if (!items || !items.length) return;
    const pulse = 0.6 + 0.4 * Math.sin(time * 4);
    const coinImg = this.assets ? this.assets.sprite('coinSheet') : null;
    const frame = coinImg ? Math.floor(time * 6) % 8 : 0;
    for (const p of items) {
      const x = Math.round(p.x - offsetX);
      const y = Math.round(p.y - offsetY);
      if (x < -30 || y < -30 || x > view.w + 30 || y > view.h + 30) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = `rgba(255,210,60,${0.20 * pulse})`;
      ctx.beginPath();
      ctx.arc(0, 0, 12 + 3 * pulse, 0, Math.PI * 2);
      ctx.fill();
      if (coinImg) {
        // Gentle bob so the stash reads as a floating pickup.
        const bob = Math.round(Math.sin(time * 3 + p.x * 0.01) * 2);
        ctx.drawImage(coinImg, frame * 56, 0, 56, 56, -14, -16 + bob, 28, 28);
      } else {
        ctx.fillStyle = '#8a6a1f';
        ctx.fillRect(-6, -4, 12, 9);
        ctx.fillStyle = '#ffd23c';
        ctx.fillRect(-6, -4, 12, 3);
        ctx.fillRect(-1, -4, 2, 9);
      }
      ctx.restore();
    }
  }

  /** Classic Expansion: surface trains (4-car sets from the sliced sheet). */
  _drawTrains(ctx, view, offsetX, offsetY, trains) {
    const img = this.assets ? this.assets.sprite('trainCars') : null;
    for (const t of trains) {
      const y = Math.round(t.y - offsetY);
      if (y < -60 || y > view.h + 60) continue;
      const len = 4 * 180;
      const centre = t.x - t.dir * (len / 2);
      if (centre + len / 2 < offsetX - 40 || centre - len / 2 > offsetX + view.w + 40) continue;
      if (!img) {
        ctx.fillStyle = '#8f979e';
        ctx.fillRect(Math.round(centre - len / 2 - offsetX), y - 18, len, 36);
        continue;
      }
      for (let i = 0; i < 4; i++) {
        const carX = t.x - t.dir * (i * 180 + 90); // car centre in world px
        const sx = Math.round(carX - offsetX);
        ctx.save();
        ctx.translate(sx, y);
        if (t.dir < 0) ctx.scale(-1, 1);
        ctx.drawImage(img, i * 180, 0, 180, 44, -88, -21, 176, 42);
        ctx.restore();
      }
    }
  }

  /** Phase 11: thunder flash, rain streaks, drifting fog banks. */
  _drawWeather(ctx, time) {
    const w = this._weather;
    if (!w) return;
    const width = this.width;
    const height = this.height;
    if (w.thunderFlash > 0.02) {
      ctx.fillStyle = `rgba(220,230,255,${(w.thunderFlash * 0.28).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }
    const rainAmt = w.rain || 0;
    if (rainAmt > 0.03) {
      const count = Math.floor(this._rainDrops.length * Math.min(1, rainAmt));
      ctx.strokeStyle = `rgba(190,225,255,${(0.35 * rainAmt + 0.08).toFixed(3)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = 0; i < count; i++) {
        const d = this._rainDrops[i];
        const y = (((d.y + time * d.speed) % 1) + 1) % 1 * height;
        const x = (((d.x + time * 0.03) % 1) + 1) % 1 * width;
        const len = d.len * height;
        ctx.moveTo(x, y);
        ctx.lineTo(x - len * 0.18, y + len);
      }
      ctx.stroke();
    }
    const fogAmt = w.fog || 0;
    if (fogAmt > 0.03) {
      if (!this._fogSprite && typeof document !== 'undefined' && typeof ctx.createRadialGradient === 'function') {
        try {
          const c = document.createElement('canvas');
          c.width = 256; c.height = 256;
          const fc = c.getContext('2d');
          const grad = fc.createRadialGradient(128, 128, 10, 128, 128, 128);
          grad.addColorStop(0, 'rgba(235,242,248,0.85)');
          grad.addColorStop(1, 'rgba(235,242,248,0)');
          fc.fillStyle = grad;
          fc.fillRect(0, 0, 256, 256);
          this._fogSprite = c;
        } catch { /* fog sprite optional */ }
      }
      const sprite = this._fogSprite;
      ctx.save();
      for (let i = 0; i < 7; i++) {
        const drift = ((time * (6 + i * 2) + i * 271) % (width + 700)) - 350;
        const fy = (i / 7) * height + Math.sin(time * 0.11 + i * 2.1) * 26;
        const fw = 420 + (i % 3) * 160;
        ctx.globalAlpha = fogAmt * 0.16;
        if (sprite) ctx.drawImage(sprite, drift - fw / 2, fy - fw / 4, fw, fw / 2);
        else { ctx.fillStyle = 'rgba(235,242,248,0.10)'; ctx.fillRect(drift - fw / 2, fy - 30, fw, 60); }
      }
      // Edge haze so distance reads foggy even between banks.
      ctx.globalAlpha = fogAmt * 0.10;
      ctx.fillStyle = '#cfe0ec';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }
  }

  /** Phase 11 night headlight beam (local coords, front = -y). */
  _drawHeadlights(ctx, dh, night) {
    if (night < 0.2) return;
    const len = 64 * night + 20;
    ctx.fillStyle = `rgba(255,240,180,${(0.10 * night).toFixed(3)})`;
    ctx.beginPath();
    ctx.moveTo(-13, -dh / 2);
    ctx.lineTo(13, -dh / 2);
    ctx.lineTo(26, -dh / 2 - len);
    ctx.lineTo(-26, -dh / 2 - len);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = `rgba(255,248,205,${(0.16 * night).toFixed(3)})`;
    ctx.fillRect(-13, -dh / 2 - 4, 8, 4);
    ctx.fillRect(5, -dh / 2 - 4, 8, 4);
  }

  /* -------------------------------------------------------- traffic lights */

  /** Orange warning cones around incident wrecks (Phase 5). */
  _drawIncidentCones(ctx, view, offsetX, offsetY) {
    const incidents = this.world.incidents;
    if (!incidents || !incidents.length) return;
    for (const inc of incidents) {
      for (const cone of inc.cones) {
        const x = Math.round(cone.x - offsetX);
        const y = Math.round(cone.y - offsetY);
        if (x < -20 || y < -20 || x > view.w + 20 || y > view.h + 20) continue;
        ctx.fillStyle = 'rgba(8,10,13,0.3)';
        ctx.beginPath();
        ctx.ellipse(x + 1, y + 5, 6, 3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e86a1e';
        ctx.beginPath();
        ctx.moveTo(x, y - 8);
        ctx.lineTo(x - 6, y + 5);
        ctx.lineTo(x + 6, y + 5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#f5f2ea';
        ctx.fillRect(x - 3.5, y - 2, 7, 2.5);
      }
    }
  }

  /** Dynamic signal heads for controlled intersections (Phase 3). */
  _drawTrafficLights(ctx, view, offsetX, offsetY, signalCtx) {
    const manager = signalCtx.manager;
    if (!manager) return;
    const t = signalCtx.time || 0;
    const ts = this.world.tileSize;
    // heading -> intersection side the traffic approaches from
    const sideOf = { 0: 'bottom', 1: 'left', 2: 'top', 3: 'right' };
    for (const controller of manager.controllers) {
      const rect = controller.rect;
      const px = rect.x * ts;
      const py = rect.y * ts;
      const pw = rect.w * ts;
      const ph = rect.h * ts;
      if (px + pw < view.left - 64 || px > view.right + 64 || py + ph < view.top - 64 || py > view.bottom + 64) {
        continue;
      }
      for (let heading = 0; heading < 4; heading++) {
        if (rect.sides && !rect.sides[sideOf[heading]]) continue;
        const pt = signalHeadPoint(rect, heading, ts);
        const sx = Math.round(pt.x - offsetX);
        const sy = Math.round(pt.y - offsetY);
        if (sx < -32 || sy < -48 || sx > view.w + 32 || sy > view.h + 48) continue;
        const state = manager.stateForHeading(controller, heading, t);
        // Pole + head box with three lamps (red top, yellow mid, green low).
        ctx.fillStyle = '#2b2f36';
        ctx.fillRect(sx - 1, sy - 16, 2, 16);
        ctx.fillStyle = '#16181d';
        ctx.fillRect(sx - 5, sy - 34, 10, 20);
        const lamps = [
          ['red', '#ff4b3e', '#401a16'],
          ['yellow', '#ffc93e', '#40350f'],
          ['green', '#3fe06f', '#123d20'],
        ];
        lamps.forEach(([name, on, off], i) => {
          ctx.fillStyle = state === name ? on : off;
          ctx.beginPath();
          ctx.arc(sx, sy - 29 + i * 6.5, 2.4, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    }
  }

  /* ----------------------------------------------------------- ground tiles */
  _drawGround(ctx, view, offsetX, offsetY, time) {
    const { terrain, variant, zone, width, height } = this.world;
    const beachStartY = this.world.beachStartY ?? BEACH_START_Y;
    const ts = this.world.tileSize;
    const margin = 1;
    const startX = Math.max(0, Math.floor(view.left / ts) - margin);
    const endX = Math.min(width - 1, Math.ceil(view.right / ts) + margin);
    const startY = Math.max(0, Math.floor(view.top / ts) - margin);
    const endY = Math.min(height - 1, Math.ceil(view.bottom / ts) + margin);

    this._drawBeach(ctx, view, offsetX, offsetY);

    for (let ty = startY; ty <= endY; ty++) {
      for (let tx = startX; tx <= endX; tx++) {
        const i = ty * width + tx;
        const type = terrain[i];
        const v = variant[i];
        // Round destination coords to whole integers so sub-pixel
        // camera movement does not cause texture bleeding between tiles.
        const sx = Math.round(tx * ts - offsetX);
        const sy = Math.round(ty * ts - offsetY);

        // The beach strip is pre-rendered as a smooth overlay; keep drawing
        // sandbox/park sand and the pond through the normal tile path.
        if (
          ty >= beachStartY &&
          (type === TileType.SAND || type === TileType.WATER)
        ) {
          continue;
        }

        if (type === TileType.WATER) {
          const frame = this.tiles.getWaterFrame(time, tx, ty, v);
          if (frame) {
            ctx.drawImage(frame, sx, sy, ts, ts);
          } else {
            ctx.drawImage(this.tiles.getTile(type, v, zone[i]), sx, sy);
          }
        } else {
          ctx.drawImage(this.tiles.getTile(type, v, zone[i]), sx, sy);
        }

        if (type === TileType.SIDEWALK || type === TileType.PLAZA) {
          this._drawCurbEdge(ctx, tx, ty, sx, sy, ts);
        }
      }
    }
  }

  /** Light kerb line where pavement meets asphalt. */
  _drawCurbEdge(ctx, tx, ty, sx, sy, ts) {
    const w = this.world;
    const road = (x, y) => w.tileAt(x, y) === TileType.ROAD;
    if (road(tx, ty - 1)) {
      ctx.fillStyle = 'rgba(238, 235, 219, 0.16)';
      ctx.fillRect(sx, sy, ts, 2);
    }
    if (road(tx, ty + 1)) {
      ctx.fillStyle = 'rgba(24, 26, 30, 0.18)';
      ctx.fillRect(sx, sy + ts - 2, ts, 2);
    }
    if (road(tx - 1, ty)) {
      ctx.fillStyle = 'rgba(238, 235, 219, 0.13)';
      ctx.fillRect(sx, sy, 2, ts);
    }
    if (road(tx + 1, ty)) {
      ctx.fillStyle = 'rgba(24, 26, 30, 0.16)';
      ctx.fillRect(sx + ts - 2, sy, 2, ts);
    }
  }

  /* --------------------------------------------------------------- shoreline */

  /** Blit the pre-rendered beach strip before the normal tile pass. */
  _drawBeach(ctx, view, offsetX, offsetY) {
    const overlay = this.tiles.beachOverlay;
    if (!overlay) return;
    const ts = this.world.tileSize;
    const top = (this.world.beachStartY ?? BEACH_START_Y) * ts;
    const worldW = this.world.width * ts;
    const worldH = this.world.height * ts;
    const left = Math.max(0, Math.floor(view.left));
    const right = Math.min(worldW, Math.ceil(view.right));
    const yTop = Math.max(top, Math.floor(view.top));
    const yBottom = Math.min(worldH, Math.ceil(view.bottom));
    const w = right - left;
    const h = yBottom - yTop;
    if (w <= 0 || h <= 0) return;

    ctx.drawImage(
      overlay,
      left,
      yTop - top,
      w,
      h,
      left - offsetX,
      yTop - offsetY,
      w,
      h,
    );
  }

  _drawShoreFoam(ctx, view, offsetX, offsetY, time) {
    const ts = this.world.tileSize;
    if (view.bottom < (this.world.beachStartY ?? BEACH_START_Y) * ts - 64) return;
    const worldW = this.world.width * ts;
    const slice = 4;
    const start = Math.max(0, Math.floor(view.left / slice) * slice - slice);
    const end = Math.min(worldW, Math.ceil(view.right) + slice);

    for (let px = start; px <= end; px += slice) {
      const tx = Math.floor(px / ts);
      const shore = this.world.shoreline[tx];
      if (!shore) continue;
      // Do not paint surf across the pier deck.
      if (this.world.tileAt(tx, shore) !== TileType.WATER) continue;

      const wave =
        Math.sin(px * 0.09 + time * 0.9) * 2.4 +
        Math.sin(px * 0.028 - time * 0.55) * 2;
      const fy = this.tiles.shoreYAt(px) + wave - offsetY;
      if (fy < -40 || fy > this.height + 40) continue;
      const sx = Math.round(px - offsetX);

      ctx.fillStyle = 'rgba(247, 250, 247, 0.55)';
      ctx.fillRect(sx, Math.round(fy) - 1, slice, 3);
      ctx.fillStyle = 'rgba(206, 242, 240, 0.32)';
      ctx.fillRect(sx, Math.round(fy + 3), slice, 2);

      const wash = Math.sin(px * 0.05 - time * 0.7 + 2) * 3;
      ctx.fillStyle = 'rgba(222, 247, 244, 0.22)';
      ctx.fillRect(sx, Math.round(fy + 9 + wash), slice, 1);

      const lace = Math.sin(px * 0.23 + time * 1.4);
      if (lace > 0.82) {
        ctx.fillStyle = 'rgba(247, 250, 247, 0.25)';
        const w = 5 + Math.round((lace - 0.82) * 50);
        ctx.fillRect(sx, Math.round(fy + 13 + wash * 0.5), w, 1);
      }
    }
  }

  /** Slow highlights drifting through the shallows. */
  _drawWaterShimmer(ctx, view, offsetX, offsetY, time) {
    const ts = this.world.tileSize;
    const worldW = this.world.width * ts;
    const start = Math.max(0, Math.floor(view.left / 8) * 8);
    const end = Math.min(worldW, Math.ceil(view.right) + 8);

    for (let px = start; px <= end; px += 8) {
      const tx = Math.floor(px / ts);
      const shore = this.world.shoreline[tx];
      if (!shore) continue;
      if (this.world.tileAt(tx, shore) !== TileType.WATER) continue;

      const base = this.tiles.shoreYAt(px) - offsetY;
      for (let k = 0; k < 3; k++) {
        const depth = 26 + k * 38 + Math.sin(px * 0.03 + time * 0.5 + k) * 3;
        const y = base + depth;
        if (y < -4 || y > this.height + 4) continue;
        const alpha =
          0.045 +
          0.035 * (0.5 + 0.5 * Math.sin(px * 0.06 + time * 0.9 + k * 2));
        const w = 5 + k * 3 + Math.round(2 * Math.sin(px * 0.08 + time + k));
        ctx.fillStyle = `rgba(196, 247, 244, ${alpha.toFixed(3)})`;
        ctx.fillRect(Math.round(px - offsetX), Math.round(y), w, 1);
      }
    }
  }

  /* ------------------------------------------------------------ parking lots */
  _drawParkingLots(ctx, view, offsetX, offsetY) {
    const ts = this.world.tileSize;
    const lots = this.world.parkingNear(view.left, view.top, view.right, view.bottom);
    for (const lot of lots) {
      const overlay = this.tiles.getParkingOverlay(lot);
      if (!overlay) continue;
      ctx.drawImage(overlay, lot.x * ts - offsetX, lot.y * ts - offsetY);
    }
  }

  /* ---------------------------------------------------------- road markings */
  _drawRoadMarkings(ctx, view, offsetX, offsetY) {
    const dashes = this.tiles.laneDashes;
    for (const dash of dashes) {
      if (
        dash.x + dash.w < view.left ||
        dash.x > view.right ||
        dash.y + dash.h < view.top ||
        dash.y > view.bottom
      ) {
        continue;
      }
      ctx.fillStyle = 'rgba(230, 217, 167, 0.62)';
      ctx.fillRect(dash.x - offsetX, dash.y - offsetY, dash.w, dash.h);
    }

    const crosswalks = this.tiles.crosswalks;
    ctx.fillStyle = 'rgba(232, 232, 216, 0.55)';
    for (const stripe of crosswalks) {
      if (
        stripe.x + stripe.w < view.left ||
        stripe.x > view.right ||
        stripe.y + stripe.h < view.top ||
        stripe.y > view.bottom
      ) {
        continue;
      }
      ctx.fillRect(stripe.x - offsetX, stripe.y - offsetY, stripe.w, stripe.h);
    }
  }

  /* --------------------------------------------------------------- buildings */
  _drawBuildings(ctx, view, offsetX, offsetY) {
    const buildings = this.world
      .buildingsNear(view.left - 48, view.top - 48, view.right + 48, view.bottom + 48)
      .sort((a, b) => a.y - b.y || a.x - b.x);

    this.buildings.beginFrame(offsetX, offsetY);

    for (const building of buildings) {
      const sx = building.x * this.world.tileSize - offsetX;
      const sy = building.y * this.world.tileSize - offsetY;
      const w = building.w * this.world.tileSize;
      const h = building.h * this.world.tileSize;

      ctx.fillStyle = 'rgba(7, 10, 13, 0.24)';
      ctx.fillRect(sx + 7, sy + 9, w, h);

      this.buildings.draw(ctx, building, sx, sy, offsetX, offsetY);
    }
  }

  /* ---------------------------------------------------- props + player car */
  _drawPropsAndCar(ctx, view, offsetX, offsetY, player, traffic = [], pedestrians = [], character = null) {
    const margin = 110;
    const props = this.world.propsNear(
      view.left - margin,
      view.top - margin,
      view.right + margin,
      view.bottom + margin,
    );

    // Ground decals (towels, lily pads) go beneath everything upright.
    for (const prop of props) {
      if (!prop.flat) continue;
      this._drawProp(ctx, prop, offsetX, offsetY);
    }

    const sortable = this._sortBuffer;
    sortable.length = 0;
    for (const prop of props) {
      if (prop.flat) continue;
      sortable.push({
        y: prop.anchor === 'center' ? prop.y : prop.y,
        prop,
      });
    }
    sortable.push({ y: player.y + 24, player: true });
    for (const vehicle of traffic) {
      // Stopped cars must still be drawn (skipping them made traffic vanish).
      sortable.push({ y: vehicle.y + 24, traffic: true, vehicle });
    }
    for (const ped of pedestrians) {
      if (ped.state === 'riding') continue; // Classic Expansion: seated passenger, hidden inside the vehicle
      sortable.push({ y: ped.y + 8, ped });
    }
    // Phase 7: the on-foot player character (char_player sheet, same
    // sprite-slicing/animation path as NPCs via _drawPedestrian).
    if (character) sortable.push({ y: character.y + 8, ped: character });
    sortable.sort((a, b) => a.y - b.y);

    for (const entry of sortable) {
      if (entry.player) {
        // Driving a possessed traffic car draws THAT car; otherwise the
        // PlayerCar sprite (also while on foot, as the parked car).
        if (this._playerVehicle) this._drawTraffic(ctx, this._playerVehicle, offsetX, offsetY);
        else this._drawPlayerCar(ctx, player, offsetX, offsetY);
      }
      else if (entry.traffic) this._drawTraffic(ctx, entry.vehicle, offsetX, offsetY);
      else if (entry.ped) {
        // Phase A1: main NPCs get a head icon when the player is close.
        const ped = entry.ped;
        const nearPlayer = ped.isMainNpc && player && Math.hypot(ped.x - player.x, ped.y - player.y) < 192;
        this._drawPedestrian(ctx, ped, offsetX, offsetY, nearPlayer);
      }
      else this._drawProp(ctx, entry.prop, offsetX, offsetY);
    }
  }

  /**
   * Pedestrian (Phase 6): sliced character sprite by facing direction +
   * distance-based walk frame, with the Phase 5 procedural body as
   * fallback when a sprite is unavailable. Talking NPCs get a speech
   * bubble with their ambient line.
   */
  _drawPedestrian(ctx, ped, offsetX, offsetY, nearPlayer = false) {
    const x = Math.round(ped.x - offsetX);
    const y = Math.round(ped.y - offsetY);
    // Cache the sprite lookup on the ped (stable across its lifetime).
    if (this.assets && ped.spriteKey && ped._imgKey !== ped.spriteKey) {
      ped._img = this.assets.sprite(ped.spriteKey);
      ped._imgKey = ped.spriteKey;
    }
    const image = ped._img || null;
    if (image) {
      // Shadow underfoot.
      ctx.fillStyle = 'rgba(8,10,13,0.30)';
      ctx.beginPath();
      ctx.ellipse(x + 1, y + 8, 9, 4, 0, 0, Math.PI * 2);
      ctx.fill();
      // Facing: angle convention atan2(dx, -dy) -> velocity (sin, -cos).
      // Snap to a 4-way sprite row from the NORMALIZED heading angle
      // atan2(vy, vx) (== atan2(dy, dx) of travel): round to the nearest
      // 90° sector and mod 4 (with +4 guard for the -PI side). No raw
      // degree interpolation crosses the 0/360 seam because ped.angle is
      // kept in [-PI, PI] by PedestrianManager._faceToward.
      const vx = Math.sin(ped.angle || 0);
      const vy = -Math.cos(ped.angle || 0);
      const heading = Math.atan2(vy, vx);
      const sector = ((Math.round(heading / (Math.PI / 2)) % 4) + 4) % 4;
      const row = [2, 0, 1, 3][sector]; // right, down, left, up
      const frame = ped.moving ? Math.floor((ped.walkCycle || 0) / 12) % 4 : 0;
      // Phase 15: idle breathing sway when standing still.
      const bob = ped.moving
        ? Math.sin(ped.bobPhase * 2.2) * 0.8
        : Math.sin(performance.now() / 900 + (ped.variant || 0)) * 0.5;
      ctx.drawImage(
        image,
        frame * 48, row * 64, 48, 64,
        x - 15, Math.round(y - 31 + bob), 30, 40,
      );
      if (ped.state === 'talking' && ped.line) this._drawSpeechBubble(ctx, ped.line, x, y - 38);
      else if (ped.isMainNpc && ped.aiEmote) this._drawEmoteBubble(ctx, ped.aiEmote, x, y - 42);
      else if (nearPlayer) this._drawMainNpcMarker(ctx, x, y - 40);
      return;
    }
    const SHIRTS = ['#c8402e', '#2f6fb2', '#3f9e4d', '#e0a100', '#7a4fa3', '#2a8f83', '#e8e3d8', '#333a45'];
    const SKIN = ['#f2c9a0', '#c98d5f', '#8a5a3b', '#6b4226'];
    const shirt = SHIRTS[Math.abs(ped.variant) % SHIRTS.length];
    const skin = SKIN[Math.abs(ped.variant >> 3) % SKIN.length];
    const bob = ped.moving ? Math.sin(ped.bobPhase * 2.2) * 1.4 : 0;
    ctx.save();
    ctx.translate(x, y);
    // shadow
    ctx.fillStyle = 'rgba(8,10,13,0.30)';
    ctx.beginPath();
    ctx.ellipse(1, 5, 6, 3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.rotate(ped.angle || 0);
    // legs (stride flicker opposite each other)
    const stride = ped.moving ? Math.sin(ped.bobPhase * 2.2) * 3 : 0;
    ctx.fillStyle = '#2c2f36';
    ctx.fillRect(-4 + stride * 0.4, 1, 3, 5);
    ctx.fillRect(1 - stride * 0.4, 1, 3, 5);
    // torso (shirt) with walk bob
    ctx.fillStyle = shirt;
    ctx.beginPath();
    ctx.ellipse(0, -2 + bob * 0.3, 4.6, 5.2, 0, 0, Math.PI * 2);
    ctx.fill();
    // head toward facing direction (local -y after rotate)
    ctx.fillStyle = skin;
    ctx.beginPath();
    ctx.arc(0, -5 + bob * 0.3, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    if (ped.state === 'talking' && ped.line) this._drawSpeechBubble(ctx, ped.line, x, y - 16);
    else if (ped.isMainNpc && ped.aiEmote) this._drawEmoteBubble(ctx, ped.aiEmote, x, y - 26);
    else if (nearPlayer) this._drawMainNpcMarker(ctx, x, y - 24);
  }

  /**
   * Phase A4: mood/emotion bubble above a main NPC's head. Glyphs map the
   * fixed emote list (server schema) to small canvas-drawn symbols — no
   * image assets needed, and they stay crisp at any zoom.
   */
  _drawEmoteBubble(ctx, emote, x, y) {
    const GLYPHS = {
      neutral: '•', happy: '☺', excited: '★', amused: '◕', grateful: '♥',
      annoyed: '✖', angry: '!', scared: '?', suspicious: '§', sad: '☹',
      thinking: '···', speech: '…',
    };
    const TINTS = {
      happy: '#7ee08a', excited: '#7ee08a', amused: '#ffd64a', grateful: '#ffd64a',
      annoyed: '#ffb04c', angry: '#ff6b5a', scared: '#6bb8ff', suspicious: '#c792ff', sad: '#5a7f9e',
    };
    const glyph = GLYPHS[emote] || '•';
    const bob = Math.sin(performance.now() / 400) * 1.2;
    ctx.save();
    ctx.font = 'bold 11px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.max(16, ctx.measureText(glyph).width + 10);
    const bx = Math.round(x - w / 2);
    const by = Math.round(y - 8 + bob);
    ctx.fillStyle = 'rgba(248,248,244,0.96)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, w, 16, 7);
    else ctx.rect(bx, by, w, 16);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 3, by + 15);
    ctx.lineTo(x + 3, by + 15);
    ctx.lineTo(x, by + 21);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = TINTS[emote] && emote !== 'angry' ? '#22252b' : '#b3261e';
    if (TINTS[emote]) {
      ctx.fillStyle = '#22252b';
      ctx.fillText(glyph, x, by + 8.5);
      ctx.fillStyle = TINTS[emote];
      ctx.beginPath();
      ctx.arc(bx + w - 3.5, by + 3.5, 2.2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      ctx.fillStyle = '#22252b';
      ctx.fillText(glyph, x, by + 8.5);
    }
    ctx.restore();
  }

  /**
   * Phase A1: small pulsing "someone to talk to" ping above a main NPC's
   * head (speech-dot badge). Phase A4 draws the mood emote bubble here
   * instead when the NPC has an active emote.
   */
  _drawMainNpcMarker(ctx, x, y) {
    const bob = Math.sin(performance.now() / 350) * 1.5;
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y + bob, 6, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 214, 74, 0.95)';
    ctx.fill();
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = 'rgba(20, 22, 26, 0.85)';
    ctx.stroke();
    ctx.fillStyle = '#22252b';
    ctx.font = 'bold 8px system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('!', x, y + bob + 0.5);
    ctx.restore();
  }

  /** Small white speech bubble for NPC ambient lines (Phase 6). */
  _drawSpeechBubble(ctx, line, x, y) {
    ctx.save();
    ctx.font = '9px system-ui, sans-serif';
    const w = Math.min(150, ctx.measureText(line).width + 12);
    const bx = Math.round(x - w / 2);
    const by = Math.round(y - 14);
    ctx.fillStyle = 'rgba(248,248,244,0.95)';
    ctx.beginPath();
    if (ctx.roundRect) ctx.roundRect(bx, by, w, 14, 4);
    else ctx.rect(bx, by, w, 14);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(x - 3, by + 13);
    ctx.lineTo(x + 3, by + 13);
    ctx.lineTo(x, by + 19);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#22252b';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(line, x, by + 7, w - 8);
    ctx.restore();
  }

  /** Damage smoke puffs above the hood (shared by traffic + player). */
  _drawDamageSmoke(ctx, damage, seed, dh) {
    if (!damage || damage <= 35) return;
    const now = performance.now();
    const puffs = damage > 75 ? 3 : damage > 55 ? 2 : 1;
    for (let i = 0; i < puffs; i++) {
      const phase = ((now / 900) + seed * 0.37 + i * 0.34) % 1;
      const r = 3 + phase * 8;
      const alpha = (1 - phase) * 0.34 * (damage / 100);
      const dark = damage > 70;
      ctx.fillStyle = dark ? `rgba(40,40,44,${alpha.toFixed(3)})` : `rgba(170,170,175,${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(Math.sin((seed + i * 7) * 12.9898) * 4 + phase * 3, -dh / 2 - phase * 16, r, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  /** Phase 8 garage repaint: cached tinted copy of a sprite (source-atop). */
  _tintedImage(image, color) {
    if (!image || !color) return image;
    if (!this._tintCache) this._tintCache = new WeakMap();
    let byColor = this._tintCache.get(image);
    if (!byColor) { byColor = new Map(); this._tintCache.set(image, byColor); }
    const hit = byColor.get(color);
    if (hit) return hit;
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const cctx = canvas.getContext('2d');
    cctx.imageSmoothingEnabled = false;
    cctx.drawImage(image, 0, 0);
    cctx.globalCompositeOperation = 'source-atop';
    cctx.globalAlpha = 0.55;
    cctx.fillStyle = color;
    cctx.fillRect(0, 0, canvas.width, canvas.height);
    byColor.set(color, canvas);
    return canvas;
  }

  /** Actual sprite for a traffic vehicle: catalog art, else generic car. */
  _vehicleImage(vehicle) {
    let image = null;
    if (vehicle.type && this.assets) {
      image = this.assets.sprite(vehicle.type.sprite);
    }
    if (!image) {
      const info = this.props.get({
        type: 'parkedCar',
        variant: (vehicle.id * 7919) % 100000,
      });
      image = info && info.image ? info.image : null;
    }
    return vehicle.customColor ? this._tintedImage(image, vehicle.customColor) : image;
  }

  _drawTraffic(ctx, vehicle, offsetX, offsetY) {
    const image = this._vehicleImage(vehicle);
    if (!image) return;
    const dw = image.width;
    const dh = image.height;

    ctx.save();
    ctx.translate(Math.round(vehicle.x - offsetX), Math.round(vehicle.y - offsetY));

    // Contact shadow.
    ctx.save();
    ctx.rotate(vehicle.angle);
    ctx.fillStyle = 'rgba(8, 10, 13, 0.28)';
    ctx.beginPath();
    ctx.ellipse(2, 4, dw * 0.42, dh * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.rotate(vehicle.angle);
    // Phase 15 body pitch: squat under acceleration, dive under braking.
    const lean = (vehicle.throttle ? 0.025 : 0) - (vehicle.brake ? 0.02 : 0);
    if (lean) ctx.scale(1, 1 + lean);
    this._drawHeadlights(ctx, dh, this._lighting?.night || 0); // Phase 11
    ctx.drawImage(image, -Math.round(dw / 2), -Math.round(dh / 2), dw, dh);
    // Phase 13 breakdown hazard blinkers.
    if (vehicle.hazards && Math.floor(performance.now() / 450) % 2 === 0) {
      ctx.fillStyle = '#ffb04c';
      ctx.beginPath();
      ctx.arc(-dw * 0.22, -dh / 2 + 3, 2.6, 0, Math.PI * 2);
      ctx.arc(dw * 0.22, -dh / 2 + 3, 2.6, 0, Math.PI * 2);
      ctx.arc(-dw * 0.22, dh / 2 - 3, 2.6, 0, Math.PI * 2);
      ctx.arc(dw * 0.22, dh / 2 - 3, 2.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // Police livery overlay (Phase 4): white band only on generic cars;
    // the police sprites already carry their own paintwork.
    if (vehicle.isPolice) {
      const hasLivery = vehicle.type && /police/.test(vehicle.type.id);
      if (!hasLivery) {
        ctx.fillStyle = 'rgba(245,245,240,0.9)';
        ctx.fillRect(-Math.round(dw / 2) + 2, 1, dw - 4, 5);
      }
      const flash = Math.floor(performance.now() / 280) % 2 === 0;
      ctx.fillStyle = flash ? '#ff3b30' : 'rgba(255,59,48,0.35)';
      ctx.beginPath();
      ctx.arc(-dw * 0.22, -3, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = flash ? 'rgba(60,140,255,0.35)' : '#3c8cff';
      ctx.beginPath();
      ctx.arc(dw * 0.22, -3, 3, 0, Math.PI * 2);
      ctx.fill();
    }
    this._drawDamageSmoke(ctx, vehicle.damage || 0, vehicle.id || 0, dh);
    ctx.restore();
  }

  /**
   * Ambient aircraft (Phase 6). Sorted by altitude so high planes pass over
   * low helicopters; each casts a displaced shadow so height reads clearly.
   */
  _drawAirTraffic(ctx, offsetX, offsetY, time, airTraffic) {
    const list = [...airTraffic].sort((a, b) => a.altitude - b.altitude);
    for (const v of list) {
      const image = v.type ? this.assets.sprite(v.type.sprite) : null;
      const dw = image ? image.width : 60;
      const dh = image ? image.height : 60;
      const x = v.x - offsetX;
      const y = v.y - offsetY;
      if (x < -160 || y < -160 || x > this.width + 160 || y > this.height + 160) continue;

      const alt = v.altitude || 0;
      // Altitude cue (bug fix): the aircraft is drawn displaced from its
      // ground-projected point (toward the sun-opposite side) and casts a
      // sprite-shaped shadow at the ground point. Drawing BOTH at the
      // same spot made planes look parked on the road/buildings.
      const ax = x - alt * 0.18;
      const ay = y - alt * 0.30;
      const scale = 1 + alt / 2200;
      const shrink = 1 - Math.min(0.25, alt / 1400);
      ctx.save();
      ctx.translate(Math.round(x), Math.round(y));
      ctx.rotate(v.angle);
      if (image && 'filter' in ctx) {
        ctx.globalAlpha = 0.38;
        ctx.filter = 'brightness(0)';
        ctx.drawImage(image, -Math.round((dw * scale * shrink) / 2), -Math.round((dh * scale * shrink) / 2), Math.round(dw * scale * shrink), Math.round(dh * scale * shrink));
        ctx.filter = 'none';
        ctx.globalAlpha = 1;
      } else {
        ctx.fillStyle = 'rgba(8, 10, 13, 0.22)';
        ctx.beginPath();
        ctx.ellipse(0, 0, dw * 0.42 * shrink, dh * 0.42 * shrink, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      if (!image) continue;
      ctx.save();
      ctx.translate(Math.round(ax), Math.round(ay));
      ctx.rotate(v.angle);
      // Bank roll: compress the silhouette slightly across the wing axis.
      const roll = Math.abs(v.bank || 0);
      if (roll > 0.01) ctx.scale(1 - roll * 0.22, 1);
      const w = dw * scale;
      const h = dh * scale;
      ctx.drawImage(image, -Math.round(w / 2), -Math.round(h / 2), Math.round(w), Math.round(h));

      // Helicopter rotor blur disc.
      if (v.kind === 'heli') {
        ctx.save();
        ctx.rotate(v.rotorPhase || 0);
        ctx.globalAlpha = 0.13;
        ctx.strokeStyle = '#dfe9f2';
        ctx.lineWidth = Math.max(1, dw * 0.02);
        ctx.beginPath();
        ctx.moveTo(-dw * 0.46, 0);
        ctx.lineTo(dw * 0.46, 0);
        ctx.moveTo(0, -dw * 0.46);
        ctx.lineTo(0, dw * 0.46);
        ctx.stroke();
        ctx.restore();
      }
      ctx.restore();
    }
  }

  /** Pulsing ground beacon + floating diamond at the active mission target. */
  _drawMissionMarker(ctx, offsetX, offsetY, time, marker) {
    const x = marker.x - offsetX;
    const y = marker.y - offsetY;
    const color =
      marker.phase === 'pickup' ? '#7ee08a'
      : marker.phase === 'checkpoint' ? '#39d5ff'
      : '#ffb04c';
    // Off-screen target: draw a pulsing edge arrow pointing toward it so
    // the next checkpoint/destination is always visible (spec: indicator).
    if (x < -40 || y < -40 || x > this.width + 40 || y > this.height + 40) {
      let cx = Math.max(36, Math.min(this.width - 36, x));
      let cy = Math.max(36, Math.min(this.height - 36, y));
      // Keep edge arrows out from behind the HUD cards (minimap/speedometer
      // on the right, controls/mission stack on the left).
      if (cx >= this.width - 36 && this.width > 700) cy = Math.max(205, Math.min(this.height - 185, cy));
      else if (cx <= 36 && this.width > 700) cy = Math.max(130, Math.min(this.height - 330, cy));
      const ang = Math.atan2(y - cy, x - cx);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(ang);
      ctx.globalAlpha = 0.75 + Math.sin(time * 5) * 0.25;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-10, -10);
      ctx.lineTo(-10, 10);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
      return;
    }
    const pulse = (time * 1.4) % 1;
    ctx.save();
    // Ground ring expanding toward the player.
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.85 * (1 - pulse);
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(x, y, 10 + pulse * 26, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 0.9;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.arc(x, y, 15, 0, Math.PI * 2);
    ctx.stroke();
    // Vertical beam.
    const bob = Math.sin(time * 3.2) * 4;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.35;
    ctx.fillRect(x - 3, y - 64 + bob, 6, 52);
    ctx.globalAlpha = 1;
    // Floating diamond.
    ctx.save();
    ctx.translate(x, y - 58 + bob);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
    ctx.restore();
  }

  _drawProp(ctx, prop, offsetX, offsetY) {
    const info = this.props.get(prop);
    if (!info || !info.image) return;
    const image = info.image;
    const scale = prop.scale || 1;
    const dw = Math.round(image.width * scale);
    const dh = Math.round(image.height * scale);
    const x = Math.round(prop.x - offsetX);
    const y = Math.round(prop.y - offsetY);

    // Classic Expansion night presentation: street lamps glow after dark.
    // Cached radial sprite (created once, fog-sprite pattern) — allocating a
    // gradient per lamp per frame was a needless hot-path cost.
    const night = this._lighting?.night || 0;
    if (prop.type === 'lamp' && night > 0.25) {
      if (!this._lampGlowSprite && typeof document !== 'undefined' && typeof ctx.createRadialGradient === 'function') {
        try {
          const c = document.createElement('canvas');
          c.width = 96; c.height = 96;
          const lc = c.getContext('2d');
          const grad = lc.createRadialGradient(48, 48, 2, 48, 48, 48);
          grad.addColorStop(0, 'rgba(255,224,150,1)');
          grad.addColorStop(1, 'rgba(255,224,150,0)');
          lc.fillStyle = grad;
          lc.fillRect(0, 0, 96, 96);
          this._lampGlowSprite = c;
        } catch { this._lampGlowSprite = null; }
      }
      if (this._lampGlowSprite) {
        ctx.save();
        ctx.globalAlpha = 0.34 * night;
        ctx.drawImage(this._lampGlowSprite, x + 5 - 48, y - dh + 12 - 48, 96, 96);
        ctx.restore();
      }
    }

    if (info.rotatable && prop.rotation) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(prop.rotation);
      ctx.drawImage(image, -Math.round(dw / 2), -Math.round(dh / 2), dw, dh);
      ctx.restore();
    } else if (info.anchor === 'center') {
      ctx.drawImage(image, x - Math.round(dw / 2), y - Math.round(dh / 2), dw, dh);
    } else if (prop.type === 'tree' || prop.type === 'palm') {
      // Phase 15 environmental animation: gentle canopy sway about the base.
      const sway = Math.sin(performance.now() / 1500 + x * 0.013 + y * 0.007) * 0.03;
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(sway);
      ctx.drawImage(image, -Math.round(dw / 2), -dh, dw, dh);
      ctx.restore();
    } else {
      ctx.drawImage(image, x - Math.round(dw / 2), y - dh, dw, dh);
    }
  }

  _drawPlayerCar(ctx, player, offsetX, offsetY) {
    const image = player.customColor ? this._tintedImage(this._carImage, player.customColor) : this._carImage;
    if (!image) return;
    const x = Math.round(player.x - offsetX);
    const y = Math.round(player.y - offsetY);
    const dw = image.width;
    const dh = image.height;

    ctx.save();
    ctx.translate(x, y);

    // Contact shadow.
    ctx.save();
    ctx.rotate(player.angle);
    ctx.fillStyle = 'rgba(8, 10, 13, 0.28)';
    ctx.beginPath();
    ctx.ellipse(2, 4, dw * 0.42, dh * 0.44, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.rotate(player.angle);
    const playerLean = (player.throttle ? 0.03 : 0) - (player.braking ? 0.022 : 0);
    if (playerLean) ctx.scale(1, 1 + playerLean);
    this._drawHeadlights(ctx, dh, this._lighting?.night || 0); // Phase 11
    ctx.drawImage(image, -Math.round(dw / 2), -Math.round(dh / 2), dw, dh);

    // Brake / reverse lights sit on the sprite's rear edge.
    if (player.braking) {
      ctx.fillStyle = 'rgba(255, 86, 70, 0.95)';
      ctx.fillRect(-11, Math.round(dh / 2) - 7, 5, 3);
      ctx.fillRect(6, Math.round(dh / 2) - 7, 5, 3);
    } else if (player.speed < -6) {
      ctx.fillStyle = 'rgba(240, 240, 222, 0.9)';
      ctx.fillRect(-11, Math.round(dh / 2) - 7, 5, 3);
      ctx.fillRect(6, Math.round(dh / 2) - 7, 5, 3);
    }

    // Nitro exhaust flames (Phase 4+): flickering twin cones at the rear.
    if (player.nitroActive) {
      const now = performance.now();
      for (const side of [-1, 1]) {
        const ex = side * 8;
        const len = 15 + Math.sin(now / 37 + side * 2.1) * 5 + Math.sin(now / 13 + side) * 4;
        ctx.fillStyle = 'rgba(255, 122, 40, 0.85)';
        ctx.beginPath();
        ctx.moveTo(ex - 4, dh / 2 - 3);
        ctx.lineTo(ex + 4, dh / 2 - 3);
        ctx.lineTo(ex, dh / 2 + len);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 210, 80, 0.95)';
        ctx.beginPath();
        ctx.moveTo(ex - 2, dh / 2 - 3);
        ctx.lineTo(ex + 2, dh / 2 - 3);
        ctx.lineTo(ex, dh / 2 + len * 0.55);
        ctx.closePath();
        ctx.fill();
      }
    }

    this._drawDamageSmoke(ctx, this._playerDamage || 0, 99991, dh);

    ctx.restore();
  }

  get stats() {
    return {
      dpr: this.dpr,
      width: this.width,
      height: this.height,
      tileCache: this.tiles.cache.size,
      laneDashes: this.tiles.laneDashes.length,
      crosswalks: this.tiles.crosswalks.length,
    };
  }
}
