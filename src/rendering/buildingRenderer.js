import { RNG } from '../core/rng.js';
import { clamp } from '../core/math.js';
import { BUILDING_PALETTES } from '../world/buildingStyles.js';

/**
 * Draws generated buildings as top-down pixel art. Every detail is derived
 * from the building seed, so the city stays deterministic yet varied.
 */
export class BuildingRenderer {
  constructor(tileFactory) {
    this.tileFactory = tileFactory;
    this.patterns = new Map();
    this.patternMatrix = null;
  }

  beginFrame(offsetX, offsetY) {
    this.patternMatrix = new DOMMatrix().translate(
      -(offsetX % 32),
      -(offsetY % 32),
    );
    for (const pattern of this.patterns.values()) {
      pattern.setTransform(this.patternMatrix);
    }
  }

  getPattern(ctx, palette) {
    const key = `${palette.texture.category}:${palette.texture.index}:${palette.roof}`;
    let pattern = this.patterns.get(key);
    if (!pattern) {
      const canvas = this.tileFactory.getRoofTexture(palette);
      pattern = ctx.createPattern(canvas, 'repeat');
      if (pattern && this.patternMatrix) pattern.setTransform(this.patternMatrix);
      this.patterns.set(key, pattern);
    }
    return pattern;
  }

  draw(ctx, building, sx, sy, offsetX, offsetY) {
    const palettes = BUILDING_PALETTES[building.style];
    const palette = palettes[building.paletteIndex];
    const w = building.w * 32;
    const h = building.h * 32;
    const rng = new RNG(building.seed);
    const pattern = this.getPattern(ctx, palette);

    // Footprint/wall base with a chunky pixel outline.
    ctx.fillStyle = palette.wall;
    ctx.fillRect(sx, sy, w, h);
    ctx.fillStyle = 'rgba(17, 20, 24, 0.65)';
    ctx.fillRect(sx, sy, w, 2);
    ctx.fillRect(sx, sy + h - 3, w, 3);
    ctx.fillRect(sx, sy, 2, h);
    ctx.fillRect(sx + w - 2, sy, 2, h);

    const style = building.style;
    if (building.roofType === 'gable' || building.roofType === 'hip') {
      this.drawHouseRoof(ctx, sx, sy, w, h, palette, building.roofType, rng);
    } else if (building.roofType === 'sawtooth') {
      this.drawSawtoothRoof(ctx, sx, sy, w, h, palette, pattern, rng);
    } else {
      this.drawFlatRoof(ctx, sx, sy, w, h, palette, pattern, building, rng);
    }

    // Ground-floor street furniture painted on the south face.
    if (style === 'warehouse' || style === 'factory') {
      this.drawLoadingBays(ctx, sx, sy, w, h, palette, rng);
    } else if (style === 'shop') {
      this.drawStorefront(ctx, sx, sy, w, h, palette, rng);
    } else if (style === 'venue') {
      this.drawVenueFront(ctx, sx, sy, w, h, palette, rng);
    } else if (style === 'house') {
      this.drawHouseDoor(ctx, sx, sy, w, h, palette, rng);
    } else if (style === 'tower' || style === 'glass' || style === 'office') {
      this.drawLobby(ctx, sx, sy, w, h, palette, rng);
    }

    // Signage last so it sits above roof equipment.
    if (building.sign) {
      this.drawSign(ctx, sx, sy, w, h, palette, building.sign, style);
    }
  }

  /* ----------------------------------------------------------- flat roofs --- */
  drawFlatRoof(ctx, sx, sy, w, h, palette, pattern, building, rng) {
    const inset = 4;
    const rx = sx + inset;
    const ry = sy + inset;
    const rw = w - inset * 2;
    const rh = h - inset * 2;

    ctx.fillStyle = pattern;
    ctx.fillRect(rx, ry, rw, rh);

    // Parapet.
    ctx.fillStyle = palette.light;
    ctx.fillRect(rx, ry, rw, 3);
    ctx.fillRect(rx, ry, 3, rh);
    ctx.fillStyle = palette.dark;
    ctx.fillRect(rx, ry + rh - 3, rw, 3);
    ctx.fillRect(rx + rw - 3, ry, 3, rh);
    ctx.fillStyle = 'rgba(16, 18, 22, 0.38)';
    ctx.fillRect(rx, ry + 3, rw, 1);
    ctx.fillRect(rx + 3, ry, 1, rh);

    const area = rw * rh;
    const detailCount = clamp(Math.round(area / 7000), 1, 6);
    const style = building.style;

    if (style === 'tower' || style === 'glass' || style === 'office') {
      // A central plant room / lift overrun.
      if (rw > 90 && rh > 70) {
        const pw = clamp(Math.round(rw * rng.float(0.22, 0.36)), 28, 70);
        const ph = clamp(Math.round(rh * rng.float(0.18, 0.3)), 22, 52);
        const px = rx + Math.round((rw - pw) * rng.float(0.2, 0.8));
        const py = ry + Math.round((rh - ph) * rng.float(0.2, 0.8));
        this.drawRooftopBox(ctx, px, py, pw, ph, palette, rng);
      }

      if ((style === 'tower' || style === 'glass') && rw > 200 && rh > 170 && rng.chance(0.6)) {
        this.drawHelipad(ctx, rx + rw * 0.62, ry + rh * 0.62, clamp(Math.round(Math.min(rw, rh) * 0.17), 18, 34));
      } else if (rng.chance(0.35)) {
        this.drawRoofGarden(ctx, rx, ry, rw, rh, rng);
      }

      if (style === 'office' && rng.chance(0.65) && rw > 100) {
        this.drawSolarArray(ctx, rx, ry, rw, rh, rng);
      }
    }

    if (style === 'warehouse' || style === 'factory') {
      this.drawRoofVents(ctx, rx, ry, rw, rh, palette, rng, detailCount + 2);
      if (rng.chance(0.6) && rw > 110) this.drawSolarArray(ctx, rx, ry, rw, rh, rng);
      if (building.style === 'factory') {
        this.drawFactoryStacks(ctx, rx, ry, rw, rh, rng);
      }
    }

    if (style === 'apartment') {
      this.drawRoofGarden(ctx, rx, ry, rw, rh, rng);
      this.drawRoofVents(ctx, rx, ry, rw, rh, palette, rng, 1);
      // Laundry / rooftop lounge umbrella.
      if (rng.chance(0.4)) {
        this.drawRoofPool(ctx, rx + rw * 0.55, ry + rh * 0.32, Math.min(40, rw * 0.2));
      }
    }

    if (style === 'venue') {
      this.drawRoofVents(ctx, rx, ry, rw, rh, palette, rng, 2);
      if (rng.chance(0.5)) this.drawRoofPool(ctx, rx + rw * 0.62, ry + rh * 0.35, Math.min(34, rw * 0.16));
    }

    if (style !== 'tower' && style !== 'glass' && style !== 'office') {
      this.drawRoofVents(ctx, rx, ry, rw, rh, palette, rng, detailCount);
    }

    // Scattered small utility details.
    for (let i = 0; i < 3; i++) {
      if (!rng.chance(0.55)) continue;
      const x = rx + rng.int(8, Math.max(9, rw - 24));
      const y = ry + rng.int(8, Math.max(9, rh - 24));
      this.drawACUnit(ctx, x, y, rng.int(12, 22), rng.int(9, 16), palette);
    }

    // Flat roof seamless edge trim.
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.06)';
    ctx.lineWidth = 1;
    ctx.strokeRect(rx + 0.5, ry + 0.5, rw - 1, rh - 1);
  }

  drawRooftopBox(ctx, x, y, w, h, palette, rng) {
    ctx.fillStyle = 'rgba(10, 12, 16, 0.25)';
    ctx.fillRect(x + 4, y + 5, w, h);
    ctx.fillStyle = palette.dark;
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = palette.light;
    ctx.fillRect(x + 2, y + 2, w - 4, h - 5);
    ctx.fillStyle = palette.roof;
    ctx.fillRect(x + 4, y + 4, w - 8, h - 9);
    for (let yy = y + 7; yy < y + h - 6; yy += 5) {
      ctx.fillStyle = 'rgba(30, 34, 38, 0.25)';
      ctx.fillRect(x + 5, yy, w - 10, 1);
    }
    // Roof access door.
    ctx.fillStyle = '#343a40';
    ctx.fillRect(x + w - 13, y + h - 12, 8, 10);
    ctx.fillStyle = '#9aa3a6';
    ctx.fillRect(x + w - 12, y + h - 11, 6, 1);
  }

  drawRoofVents(ctx, rx, ry, rw, rh, palette, rng, count) {
    for (let i = 0; i < count; i++) {
      const x = rx + rng.int(10, Math.max(11, rw - 30));
      const y = ry + rng.int(10, Math.max(11, rh - 24));
      const type = rng.next();
      if (type < 0.5) {
        this.drawACUnit(ctx, x, y, rng.int(14, 26), rng.int(10, 18), palette);
      } else if (type < 0.8) {
        // Skylight.
        ctx.fillStyle = '#28323a';
        ctx.fillRect(x, y, 24, 10);
        ctx.fillStyle = '#7fb0bd';
        ctx.fillRect(x + 2, y + 2, 20, 6);
        ctx.fillStyle = 'rgba(255,255,255,0.35)';
        ctx.fillRect(x + 3, y + 2, 12, 1);
      } else {
        // Roof hatch.
        ctx.fillStyle = palette.dark;
        ctx.fillRect(x, y, 16, 14);
        ctx.fillStyle = palette.light;
        ctx.fillRect(x + 2, y + 2, 12, 10);
        ctx.fillStyle = palette.roof;
        ctx.fillRect(x + 4, y + 4, 8, 6);
      }
    }
  }

  drawACUnit(ctx, x, y, w, h, palette) {
    ctx.fillStyle = 'rgba(8, 10, 12, 0.25)';
    ctx.fillRect(x + 3, y + 3, w, h);
    ctx.fillStyle = '#262b31';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#b9bdb6';
    ctx.fillRect(x + 1, y + 1, w - 2, h - 3);
    ctx.fillStyle = '#8d938d';
    ctx.fillRect(x + 3, y + 3, w - 6, h - 7);
    // Tiny fan.
    ctx.fillStyle = '#4d5458';
    ctx.fillRect(x + Math.floor(w / 2) - 2, y + Math.floor(h / 2) - 2, 5, 5);
    ctx.fillStyle = '#d7d9d0';
    ctx.fillRect(x + Math.floor(w / 2) - 1, y + Math.floor(h / 2) - 1, 3, 3);
    ctx.fillStyle = '#34393d';
    ctx.fillRect(x + 2, y + h - 4, w - 4, 1);
  }

  drawHelipad(ctx, cx, cy, r) {
    drawPixelDisc(ctx, cx, cy, r, '#3b4146');
    drawPixelRing(ctx, cx, cy, r, 2, '#d9d5bd');
    drawPixelRing(ctx, cx, cy, Math.max(4, r - 7), 1, 'rgba(217,213,189,0.5)');
    ctx.fillStyle = '#efe9d2';
    const bw = Math.max(7, Math.round(r * 0.42));
    const bh = Math.max(10, Math.round(r * 0.8));
    const bx = cx - Math.floor(bw / 2);
    const by = cy - Math.floor(bh / 2);
    ctx.fillRect(bx, by, 3, bh);
    ctx.fillRect(bx + bw - 3, by, 3, bh);
    ctx.fillRect(bx + 3, cy - 2, bw - 6, 4);
    ctx.fillStyle = '#9aa4a2';
    ctx.fillRect(cx - 1, cy - 1, 2, 2);
  }

  drawRoofGarden(ctx, rx, ry, rw, rh, rng) {
    const gw = Math.min(rw * 0.45, 90);
    const gh = Math.min(rh * 0.35, 60);
    const gx = rx + rng.float(0.05, 0.55) * (rw - gw);
    const gy = ry + rng.float(0.05, 0.55) * (rh - gh);
    ctx.fillStyle = '#3d5a36';
    ctx.fillRect(gx, gy, gw, gh);
    ctx.fillStyle = '#547a45';
    ctx.fillRect(gx + 2, gy + 2, gw - 4, gh - 4);
    const r2 = new RNG(Math.round(gx * 13 + gy * 7) + 3);
    for (let i = 0; i < 10; i++) {
      ctx.fillStyle = r2.chance(0.5) ? '#6b9a56' : '#476b3d';
      ctx.fillRect(gx + r2.int(3, Math.max(4, gw - 5)), gy + r2.int(3, Math.max(4, gh - 5)), 3, 3);
    }
    ctx.fillStyle = 'rgba(22, 38, 20, 0.5)';
    ctx.fillRect(gx, gy + gh - 1, gw, 1);
  }

  drawRoofPool(ctx, cx, cy, r) {
    const w = Math.round(r * 2);
    const h = Math.round(r * 1.35);
    const x = Math.round(cx - w / 2);
    const y = Math.round(cy - h / 2);
    ctx.fillStyle = '#c9c3aa';
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = '#3f7f9d';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#67a9bd';
    ctx.fillRect(x + 2, y + 2, w - 4, 2);
    ctx.fillStyle = '#bfe6e8';
    ctx.fillRect(x + 5, y + Math.round(h * 0.55), Math.max(4, w - 14), 1);
  }

  drawSolarArray(ctx, rx, ry, rw, rh, rng) {
    const cols = clamp(Math.floor(rw / 26), 2, 5);
    const rows = clamp(Math.floor(rh / 26), 1, 3);
    const pw = 16;
    const ph = 9;
    const startX = rx + rng.int(8, Math.max(9, rw - cols * 20 - 8));
    const startY = ry + rng.int(8, Math.max(9, rh - rows * 13 - 8));
    for (let row = 0; row < rows; row++) {
      for (let col = 0; col < cols; col++) {
        const x = startX + col * 20;
        const y = startY + row * 13;
        ctx.fillStyle = '#1f2e3a';
        ctx.fillRect(x, y, pw, ph);
        ctx.fillStyle = '#3e6680';
        ctx.fillRect(x + 1, y + 1, pw - 2, ph - 2);
        for (let yy = y + 3; yy < y + ph - 1; yy += 3) {
          ctx.fillStyle = 'rgba(13, 28, 38, 0.7)';
          ctx.fillRect(x + 1, yy, pw - 2, 1);
        }
        ctx.fillStyle = 'rgba(255,255,255,0.22)';
        ctx.fillRect(x + 2, y + 2, pw - 4, 1);
      }
    }
  }

  drawFactoryStacks(ctx, rx, ry, rw, rh, rng) {
    const count = rng.int(1, 3);
    for (let i = 0; i < count; i++) {
      const x = rx + rng.int(16, Math.max(17, rw - 32));
      const y = ry + rng.int(12, Math.max(13, rh - 32));
      const r = rng.int(7, 12);
      drawPixelDisc(ctx, x, y, r + 2, '#262a2f');
      drawPixelDisc(ctx, x, y, r, '#8f8a7d');
      drawPixelDisc(ctx, x, y, Math.max(3, r - 4), '#4b4a43');
      ctx.fillStyle = '#d9d4bc';
      ctx.fillRect(x - 1, y - 1, 2, 2);
      // a wisp of steam
      ctx.fillStyle = 'rgba(230, 232, 224, 0.16)';
      ctx.fillRect(x + r - 2, y - r - 5, 7, 3);
      ctx.fillRect(x + r, y - r - 9, 5, 3);
    }
  }

  /* ------------------------------------------------------------ house roof --- */
  drawHouseRoof(ctx, sx, sy, w, h, palette, roofType, rng) {
    const eave = 3;
    const rx = sx + eave;
    const ry = sy + eave;
    const rw = w - eave * 2;
    const rh = h - eave * 2;

    ctx.fillStyle = '#2c241d';
    ctx.fillRect(sx, sy, w, h);
    ctx.fillStyle = palette.wall;
    ctx.fillRect(sx + 1, sy + 1, w - 2, h - 2);

    if (roofType === 'hip') {
      // Four sloped planes, all kept within the roof's own colour family.
      const cx = rx + rw / 2;
      const cy = ry + rh / 2;
      const lit = shade(palette.roof, 20);
      const mid = shade(palette.roof, -2);
      const shade1 = shade(palette.roof, -16);
      const shade2 = shade(palette.roof, -28);
      ctx.fillStyle = lit;
      poly(ctx, [
        [rx, ry],
        [rx + rw, ry],
        [cx + rw * 0.16, cy],
        [cx - rw * 0.16, cy],
      ]);
      ctx.fillStyle = mid;
      poly(ctx, [
        [rx, ry],
        [cx - rw * 0.16, cy],
        [cx - rw * 0.16, ry + rh],
        [rx, ry + rh],
      ]);
      ctx.fillStyle = shade1;
      poly(ctx, [
        [rx + rw, ry],
        [rx + rw, ry + rh],
        [cx + rw * 0.16, ry + rh],
        [cx + rw * 0.16, cy],
      ]);
      ctx.fillStyle = shade2;
      poly(ctx, [
        [cx - rw * 0.16, cy],
        [cx + rw * 0.16, cy],
        [cx + rw * 0.16, ry + rh],
        [cx - rw * 0.16, ry + rh],
      ]);
      drawShingles(ctx, rx, ry, rw, rh, palette, 'h', rng);
      // Hip ridges.
      ctx.strokeStyle = 'rgba(38, 26, 20, 0.42)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(cx - rw * 0.16, cy);
      ctx.moveTo(rx + rw, ry);
      ctx.lineTo(cx + rw * 0.16, cy);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 240, 218, 0.14)';
      ctx.fillRect(cx - rw * 0.16, cy - 1, rw * 0.32, 1);
    } else {
      const horizontal = rw >= rh;
      if (horizontal) {
        const mid = ry + rh / 2;
        ctx.fillStyle = shade(palette.roof, 14);
        ctx.fillRect(rx, ry, rw, Math.floor(rh / 2));
        ctx.fillStyle = shade(palette.roof, -8);
        ctx.fillRect(rx, mid, rw, rh - Math.floor(rh / 2));
        ctx.fillStyle = shade(palette.roof, -24);
        ctx.fillRect(rx, mid - 1, rw, 2);
        drawShingles(ctx, rx, ry, rw, Math.floor(rh / 2), palette, 'h', rng);
        drawShingles(ctx, rx, mid, rw, rh - Math.floor(rh / 2), palette, 'h', rng);
      } else {
        const mid = rx + rw / 2;
        ctx.fillStyle = shade(palette.roof, 14);
        ctx.fillRect(rx, ry, Math.floor(rw / 2), rh);
        ctx.fillStyle = shade(palette.roof, -8);
        ctx.fillRect(mid, ry, rw - Math.floor(rw / 2), rh);
        ctx.fillStyle = shade(palette.roof, -24);
        ctx.fillRect(mid - 1, ry, 2, rh);
        drawShingles(ctx, rx, ry, Math.floor(rw / 2), rh, palette, 'v', rng);
        drawShingles(ctx, mid, ry, rw - Math.floor(rw / 2), rh, palette, 'v', rng);
      }
      // Ridge cap.
      ctx.fillStyle = shade(palette.roof, -24);
      if (horizontal) ctx.fillRect(rx, ry + rh / 2 - 1, rw, 2);
      else ctx.fillRect(rx + rw / 2 - 1, ry, 2, rh);
    }

    // Eave outline.
    ctx.strokeStyle = 'rgba(28, 24, 18, 0.65)';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx + 1.5, sy + 1.5, w - 3, h - 3);

    // Chimney.
    if (rng.chance(0.7)) {
      const cw = rng.int(6, 10);
      const ch = rng.int(6, 9);
      const cx = sx + rng.int(10, Math.max(11, w - cw - 10));
      const cy = sy + rng.int(8, Math.max(9, h - ch - 8));
      ctx.fillStyle = 'rgba(10, 8, 6, 0.32)';
      ctx.fillRect(cx + 3, cy + 3, cw, ch);
      ctx.fillStyle = '#4a2f24';
      ctx.fillRect(cx, cy, cw, ch);
      ctx.fillStyle = '#9c5a44';
      ctx.fillRect(cx + 1, cy + 1, cw - 2, ch - 2);
      ctx.fillStyle = '#2d1d16';
      ctx.fillRect(cx + 2, cy + 2, cw - 4, 2);
    }

    // Skylight.
    if (rng.chance(0.45) && w > 70) {
      const sw = 12;
      const sh = 7;
      const sx2 = rx + rng.int(6, Math.max(7, rw - sw - 6));
      const sy2 = ry + rng.int(6, Math.max(7, rh - sh - 6));
      ctx.fillStyle = '#1f3138';
      ctx.fillRect(sx2, sy2, sw, sh);
      ctx.fillStyle = '#6ba3b0';
      ctx.fillRect(sx2 + 1, sy2 + 1, sw - 2, sh - 2);
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.fillRect(sx2 + 2, sy2 + 2, sw - 5, 1);
    }
  }

  /* --------------------------------------------------------- sawtooth roof --- */
  drawSawtoothRoof(ctx, sx, sy, w, h, palette, pattern, rng) {
    const inset = 5;
    const rx = sx + inset;
    const ry = sy + inset;
    const rw = w - inset * 2;
    const rh = h - inset * 2;

    ctx.fillStyle = pattern;
    ctx.fillRect(rx, ry, rw, rh);

    // Sawtooth bands running across the short axis.
    const step = 18;
    for (let x = rx; x < rx + rw; x += step) {
      const bw = Math.min(step, rx + rw - x);
      ctx.fillStyle = 'rgba(12, 16, 20, 0.28)';
      ctx.fillRect(x, ry, 2, rh);
      ctx.fillStyle = 'rgba(226, 230, 226, 0.1)';
      ctx.fillRect(x + 8, ry, 3, rh);
      ctx.fillStyle = 'rgba(12, 16, 20, 0.15)';
      ctx.fillRect(x + 11, ry, 1, rh);
    }

    ctx.fillStyle = palette.light;
    ctx.fillRect(rx, ry, rw, 3);
    ctx.fillStyle = palette.dark;
    ctx.fillRect(rx, ry + rh - 3, rw, 3);
    ctx.fillRect(rx + rw - 3, ry, 3, rh);

    this.drawRoofVents(ctx, rx, ry, rw, rh, palette, rng, 3);
    for (let i = 0; i < 2; i++) {
      const x = rx + rng.int(8, Math.max(9, rw - 40));
      const y = ry + rng.int(8, Math.max(9, rh - 20));
      ctx.fillStyle = '#2b3036';
      ctx.fillRect(x, y, 34, 8);
      ctx.fillStyle = '#7c8790';
      ctx.fillRect(x + 2, y + 2, 30, 4);
      ctx.fillStyle = 'rgba(255,255,255,0.25)';
      ctx.fillRect(x + 3, y + 2, 12, 1);
    }
  }

  /* ------------------------------------------------------------- facades --- */
  drawLoadingBays(ctx, sx, sy, w, h, palette, rng) {
    const count = clamp(Math.floor(w / 90), 1, 3);
    const doorW = 26;
    const gap = 14;
    const total = count * doorW + (count - 1) * gap;
    let x = sx + Math.round((w - total) / 2);
    for (let i = 0; i < count; i++) {
      ctx.fillStyle = '#242a2f';
      ctx.fillRect(x, sy + h - 15, doorW, 13);
      ctx.fillStyle = '#b9bdb4';
      ctx.fillRect(x + 1, sy + h - 14, doorW - 2, 10);
      for (let y = sy + h - 12; y < sy + h - 5; y += 3) {
        ctx.fillStyle = 'rgba(66, 70, 68, 0.55)';
        ctx.fillRect(x + 2, y, doorW - 4, 1);
      }
      ctx.fillStyle = '#d9a32e';
      ctx.fillRect(x, sy + h - 17, doorW, 2);
      ctx.fillStyle = '#20242b';
      ctx.fillRect(x, sy + h - 17, 3, 2);
      ctx.fillRect(x + doorW - 3, sy + h - 17, 3, 2);
      x += doorW + gap;
    }
  }

  drawStorefront(ctx, sx, sy, w, h, palette, rng) {
    // Striped awning along the pavement-facing side.
    const aw = w - 12;
    const ax = sx + 6;
    const ay = sy + h - 13;
    const stripes = Math.max(4, Math.floor(aw / 9));
    for (let i = 0; i < stripes; i++) {
      ctx.fillStyle = i % 2 === 0 ? palette.accent : '#f2ead6';
      ctx.fillRect(ax + Math.round((i * aw) / stripes), ay, Math.ceil(aw / stripes), 6);
    }
    ctx.fillStyle = 'rgba(20, 22, 26, 0.55)';
    ctx.fillRect(ax, ay + 6, aw, 1);
    // Door + window.
    ctx.fillStyle = '#263238';
    ctx.fillRect(sx + 8, sy + h - 7, 9, 5);
    ctx.fillStyle = '#6f9aa3';
    ctx.fillRect(sx + 22, sy + h - 7, 15, 4);
    ctx.fillStyle = 'rgba(255,255,255,0.3)';
    ctx.fillRect(sx + 23, sy + h - 7, 5, 1);
  }

  drawVenueFront(ctx, sx, sy, w, h, palette, rng) {
    // Marquee bulbs along the front edge.
    const count = clamp(Math.floor(w / 16), 4, 14);
    for (let i = 0; i < count; i++) {
      const x = sx + 8 + i * ((w - 16) / count);
      ctx.fillStyle = i % 2 === 0 ? '#ffe9ae' : 'rgba(255, 233, 174, 0.45)';
      ctx.fillRect(Math.round(x), sy + h - 12, 4, 3);
    }
    ctx.fillStyle = 'rgba(16, 18, 22, 0.55)';
    ctx.fillRect(sx + 6, sy + h - 8, w - 12, 2);
    // Doors.
    const doors = clamp(Math.floor(w / 100), 1, 2);
    for (let i = 0; i < doors; i++) {
      const x = sx + Math.round((w / (doors + 1)) * (i + 1)) - 8;
      ctx.fillStyle = '#202a31';
      ctx.fillRect(x, sy + h - 9, 16, 7);
      ctx.fillStyle = '#6d9aa3';
      ctx.fillRect(x + 1, sy + h - 8, 14, 4);
    }
  }

  drawHouseDoor(ctx, sx, sy, w, h, palette, rng) {
    const dx = sx + Math.round(w * rng.float(0.35, 0.6));
    ctx.fillStyle = 'rgba(24, 20, 16, 0.4)';
    ctx.fillRect(dx - 1, sy + h - 9, 12, 8);
    ctx.fillStyle = '#5b3d29';
    ctx.fillRect(dx, sy + h - 8, 9, 6);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(dx + 6, sy + h - 5, 1, 1);
    // Front step.
    ctx.fillStyle = '#b9b09a';
    ctx.fillRect(dx - 3, sy + h - 2, 15, 2);
  }

  drawLobby(ctx, sx, sy, w, h, palette, rng) {
    const dw = Math.min(26, Math.round(w * 0.2));
    const dx = sx + Math.round((w - dw) / 2);
    ctx.fillStyle = 'rgba(14, 17, 20, 0.55)';
    ctx.fillRect(dx - 4, sy + h - 12, dw + 8, 10);
    ctx.fillStyle = '#7fb0bd';
    ctx.fillRect(dx, sy + h - 10, dw, 6);
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(dx + 2, sy + h - 10, dw - 6, 1);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(dx + Math.round(dw / 2) - 1, sy + h - 4, 2, 2);
  }

  /* --------------------------------------------------------------- signage --- */
  drawSign(ctx, sx, sy, w, h, palette, text, style) {
    const isShop = style === 'shop' || style === 'venue';
    const isWarehouse = style === 'warehouse' || style === 'factory';
    const bandH = isShop ? 15 : 18;
    let fontSize = clamp(Math.floor(w / Math.max(6, text.length * 0.62)), 8, 20);
    if (isShop) fontSize = clamp(fontSize, 8, 14);

    ctx.font = `bold ${fontSize}px Consolas, monospace`;
    const textW = Math.ceil(ctx.measureText(text).width);
    const pad = isShop ? 8 : 12;
    const panelW = Math.min(w - 10, textW + pad * 2);
    const panelH = bandH;
    const pxLeft = sx + Math.round((w - panelW) / 2);
    let pyTop = sy + 8;
    if (isShop) pyTop = sy + h - 30;
    if (isWarehouse) pyTop = sy + Math.round(h * 0.35);

    ctx.fillStyle = 'rgba(12, 14, 18, 0.85)';
    ctx.fillRect(pxLeft, pyTop, panelW, panelH);
    ctx.fillStyle = palette.accent;
    ctx.fillRect(pxLeft, pyTop, panelW, 2);
    ctx.fillRect(pxLeft, pyTop + panelH - 2, panelW, 2);
    ctx.fillStyle = '#f9f3dc';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = `bold ${fontSize}px Consolas, monospace`;
    ctx.fillText(text, pxLeft + panelW / 2, pyTop + panelH / 2 + 1);

    if (isShop) {
      // Hanging sign brackets.
      ctx.fillStyle = 'rgba(25, 27, 30, 0.7)';
      ctx.fillRect(pxLeft + 4, pyTop - 3, 2, 3);
      ctx.fillRect(pxLeft + panelW - 6, pyTop - 3, 2, 3);
    }
  }
}

/* ------------------------------------------------------------- utilities --- */
function drawPixelDisc(ctx, cx, cy, r, color) {
  ctx.fillStyle = color;
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r + r * 0.5) {
        ctx.fillRect(Math.round(cx + x), Math.round(cy + y), 1, 1);
      }
    }
  }
}

function drawPixelRing(ctx, cx, cy, r, thickness, color) {
  const inner = (r - thickness) * (r - thickness);
  const outer = r * r + r * 0.5;
  ctx.fillStyle = color;
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = x * x + y * y;
      if (d <= outer && d >= inner) {
        ctx.fillRect(Math.round(cx + x), Math.round(cy + y), 1, 1);
      }
    }
  }
}

function poly(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
  ctx.closePath();
  ctx.fill();
}

function drawShingles(ctx, x, y, w, h, palette, orientation, rng) {
  ctx.fillStyle = 'rgba(28, 20, 16, 0.22)';
  if (orientation === 'h') {
    for (let yy = y + 4; yy < y + h; yy += 5) {
      ctx.fillRect(x, yy, w, 1);
    }
    if (w > 28) {
      for (let yy = y + 4; yy < y + h; yy += 5) {
        const offset = (yy / 5) % 2 === 0 ? 7 : 3;
        for (let xx = x + offset; xx < x + w; xx += 13) {
          ctx.fillRect(xx, yy - 4, 1, 4);
        }
      }
    }
  } else {
    for (let xx = x + 4; xx < x + w; xx += 5) {
      ctx.fillRect(xx, y, 1, h);
    }
    if (h > 28) {
      for (let xx = x + 4; xx < x + w; xx += 5) {
        const offset = (xx / 5) % 2 === 0 ? 7 : 3;
        for (let yy = y + offset; yy < y + h; yy += 13) {
          ctx.fillRect(xx - 4, yy, 4, 1);
        }
      }
    }
  }
  ctx.fillStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.fillRect(x, y, w, 1);
}

function shade(hex, amount) {
  const value = hex.replace('#', '');
  const num = parseInt(value, 16);
  const r = clamp(((num >> 16) & 255) + amount, 0, 255);
  const g = clamp(((num >> 8) & 255) + amount, 0, 255);
  const b = clamp((num & 255) + amount, 0, 255);
  return `rgb(${r}, ${g}, ${b})`;
}
