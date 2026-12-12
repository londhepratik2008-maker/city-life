import { TileType, Zone } from '../world/tileTypes.js';
import { BEACH_START_Y } from '../world/districts.js';
import { RNG } from '../core/rng.js';
import { clamp } from '../core/math.js';

const WATER_INDICES = [8, 9, 12, 13];
// The texture packs hold four colour schemes x four grain variants: indices
// 0,4,8,12 are one material, 1,5,9,13 the next, and so on. Sampling 0..3 mixes
// four unrelated colours per tile, which looked like camouflage. Stay inside a
// single scheme (0,4,8,12) so large lawns, beaches and boardwalks read cleanly.
const GRASS_INDICES = [0, 4, 8, 12];
const DIRT_INDICES = [0, 4, 8, 12];

// The supplied beach strip is 480×896: four 480×224 variants stacked. Each
// band runs dry sand → pebble line → wet sand → surf → shallows → deep water.
const BEACH_BAND = 224;
const BEACH_CROP = 32;
const BEACH_X = [0, 96, 192, 288];

/**
 * Builds and caches every 32×32 ground tile canvas from the loaded texture
 * pack. Textures are tinted/derived here so the renderer can simply blit.
 */
export class TileFactory {
  constructor(assets, world) {
    this.assets = assets;
    this.world = world;
    this.cache = new Map();
    this.roofCache = new Map();
    this.parkingOverlays = new Map();
    this.laneDashes = [];
    this.crosswalks = [];
    this.textureSets = {};

    for (const category of [
      'grass',
      'dirt',
      'sand',
      'water',
      'stone',
      'brick',
      'wood',
      'metal',
    ]) {
      this.textureSets[category] = assets.textureList(category);
    }

    this.packWaterFrames = WATER_INDICES.map((i) => this.textureSets.water[i]).filter(Boolean);
    this.beachSheet = assets.sprite('beach');
    this.sandDry = [];
    this.sandWet = [];
    this.sandPebble = [];
    this.waterBubbles = [];
    this.waterTiers = [];
    this.beachOverlay = null;
    this.shoreCurve = null;
    this.buildBeachTiles();
    this.buildWaterTiles();
    this.buildShoreCurve();
    this.buildBeachOverlay();
    this.buildRoadOverlays();
    this.buildParkingOverlays();
  }

  /** Slice the beach strip into sand, pebble, wet-sand and foam materials. */
  buildBeachTiles() {
    const sheet = this.beachSheet;
    if (!sheet) return;

    const cut = (sx, sy) => {
      const [canvas, ctx] = makeCanvas(BEACH_CROP, BEACH_CROP);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(
        sheet,
        sx,
        sy,
        BEACH_CROP,
        BEACH_CROP,
        0,
        0,
        BEACH_CROP,
        BEACH_CROP,
      );
      return canvas;
    };

    for (let i = 0; i < 4; i++) {
      const sx = BEACH_X[i];
      const band = i * BEACH_BAND;
      // Sand and pebbles are sampled from the first variant so the crop always
      // lands on the right material; the four x offsets still vary the grain.
      this.sandDry.push(cut(sx, band + 4));
      this.sandPebble.push(cut(sx, 48));
      this.sandWet.push(cut(sx, 86));
      // Keep only the bright foam pixels; the teal water becomes transparent
      // so the shapes can be layered over the generated depth gradient.
      this.waterBubbles.push(this.extractFoam(sx, band + 122));
    }
  }

  extractFoam(sx, sy) {
    const sheet = this.beachSheet;
    if (!sheet) return null;
    const [canvas, ctx] = makeCanvas(BEACH_CROP, BEACH_CROP);
    ctx.drawImage(sheet, sx, sy, BEACH_CROP, BEACH_CROP, 0, 0, BEACH_CROP, BEACH_CROP);
    const image = ctx.getImageData(0, 0, BEACH_CROP, BEACH_CROP);
    const data = image.data;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      // The sheet's bubbles are white or light turquoise; both are much
      // brighter than the surrounding water. This also drops the wave fills.
      if (r > 90 && g > 190 && b > 190) {
        data[i] = 245;
        data[i + 1] = 250;
        data[i + 2] = 248;
        data[i + 3] = 225;
      } else {
        data[i + 3] = 0;
      }
    }
    ctx.putImageData(image, 0, 0);
    return canvas;
  }

  /** Seamless turquoise tiles for the park pond (and any non-beach water). */
  buildWaterTiles() {
    const tiers = [
      { base: '#3ec3c6', alpha: 0.42 },
      { base: '#12a7ae', alpha: 0.35 },
      { base: '#0a879b', alpha: 0.28 },
    ];

    this.waterTiers = tiers.map((tier, index) => {
      const rng = new RNG(0x77a1 + index * 811);
      const bubbles = Array.from({ length: 5 + index * 2 }, () => ({
        x: rng.float(0, 32),
        y: rng.float(0, 32),
        r: rng.float(1.2, 3.8),
        phase: rng.float(0, Math.PI * 2),
      }));

      return Array.from({ length: 4 }, (_, frame) => {
        const [canvas, ctx] = makeCanvas(32, 32);
        ctx.fillStyle = tier.base;
        ctx.fillRect(0, 0, 32, 32);
        ctx.strokeStyle = `rgba(244, 252, 250, ${tier.alpha})`;
        ctx.lineWidth = 1;

        for (const bubble of bubbles) {
          const y = bubble.y + Math.sin(bubble.phase + frame * 0.8) * 0.9;
          // Draw wrapped copies so bubbles crossing a tile edge stay seamless.
          for (const ox of [-32, 0, 32]) {
            for (const oy of [-32, 0, 32]) {
              ctx.beginPath();
              ctx.arc(bubble.x + ox, y + oy, bubble.r, 0.2, Math.PI * 1.3);
              ctx.stroke();
            }
          }
        }

        ctx.fillStyle = 'rgba(255, 255, 255, 0.3)';
        for (let i = 0; i < 3; i++) {
          const x = rng.int(0, 31);
          const y = rng.int(0, 31);
          ctx.fillRect(x, y, 1, 1);
          if (x === 0) ctx.fillRect(31, y, 1, 1);
          if (y === 0) ctx.fillRect(x, 31, 1, 1);
        }
        return canvas;
      });
    });
  }

  /**
   * Pre-render the whole beach as one smooth strip. The asset's materials are
   * used as repeating patterns, and the surf line is interpolated between tile
   * columns so the shoreline no longer steps in 32 px blocks.
   */
  buildBeachOverlay() {
    if (!this.beachSheet || !this.sandDry.length || !this.world.shoreline) return;

    const ts = this.world.tileSize;
    const width = this.world.width * ts;
    const top = (this.world.beachStartY ?? BEACH_START_Y) * ts;
    const height = this.world.height * ts - top;
    if (height <= 0) return;

    const [canvas, ctx] = makeCanvas(width, height);
    ctx.imageSmoothingEnabled = false;

    const sandPattern = ctx.createPattern(this.mirrorCanvas(this.sandDry[0]), 'repeat');
    const pebblePattern = ctx.createPattern(this.mirrorCanvas(this.sandPebble[1]), 'repeat');
    const wetPattern = ctx.createPattern(this.mirrorCanvas(this.sandWet[2]), 'repeat');

    // Dry sand base.
    ctx.fillStyle = sandPattern;
    ctx.fillRect(0, 0, width, height);

    const shoreAt = (px) => this.shoreYAt(px) - top;

    // Faint wind ripples across the dry sand (kept very subtle — at full
    // strength they read as seam lines across the beach).
    ctx.strokeStyle = 'rgba(209, 187, 147, 0.09)';
    ctx.lineWidth = 1;
    for (const distance of [72, 112, 156, 205]) {
      const path = new Path2D();
      path.moveTo(0, shoreAt(0) - distance);
      for (let x = 4; x <= width; x += 4) {
        path.lineTo(
          x,
          shoreAt(x) - distance + Math.sin(x * 0.04 + distance) * 3.5,
        );
      }
      ctx.stroke(path);
    }
    const band = (topOffset, bottomOffset) => {
      const path = new Path2D();
      path.moveTo(0, shoreAt(0) + topOffset);
      for (let x = 4; x <= width; x += 4) {
        path.lineTo(x, shoreAt(x) + topOffset);
      }
      for (let x = width; x >= 0; x -= 4) {
        path.lineTo(x, shoreAt(x) + bottomOffset);
      }
      path.closePath();
      return path;
    };

    // Pebble line then wet sand, both following the coastline. Bands
    // OVERLAP their successor by 4px (drawn later = covered): adjacent
    // fills sharing an exact fractional edge leave hairline gaps where
    // anti-aliased coverage on both sides sums to <1 (white slivers).
    // Using 4px overlap ensures solid coverage even with anti-aliasing.
    ctx.fillStyle = pebblePattern;
    ctx.fill(band(-44, -21));

    // Soften the hard material joins with a little dry sand.
    ctx.globalAlpha = 0.5;
    ctx.fillStyle = sandPattern;
    ctx.fill(band(-48, -37));
    ctx.fill(band(-29, -21));
    ctx.globalAlpha = 1;

    // Wet sand extends 4px under the shoreline, overlapping the water
    // edge so anti-aliasing never leaves a white gap between terrain layers.
    ctx.fillStyle = wetPattern;
    ctx.fill(band(-27, 4)); // bleeds 4px under the water bands drawn next

    // A scatter of loose pebbles above the main line.
    const grit = new RNG(0x5eab1);
    for (let i = 0; i < 420; i++) {
      const x = grit.int(0, width - 1);
      const above = grit.int(2, 22);
      const y = shoreAt(x) - 42 - above;
      ctx.fillStyle = grit.chance(0.5)
        ? 'rgba(154, 140, 124, 0.32)'
        : 'rgba(183, 168, 150, 0.3)';
      ctx.fillRect(x, y, grit.chance(0.18) ? 2 : 1, 1);
    }

    // Water: stacked depth bands in the asset's teal palette. Following the
    // shoreline means colour is tied to actual depth, not screen row.
    const depthStops = [
      [0, [95, 208, 210]],
      [20, [70, 197, 199]],
      [55, [38, 180, 184]],
      [110, [18, 167, 174]],
      [190, [13, 152, 163]],
      [290, [10, 137, 156]],
      [420, [6, 121, 145]],
      [600, [3, 110, 131]],
      [900, [1, 103, 124]],
    ];
    const colorAt = (depth) => {
      for (let i = 1; i < depthStops.length; i++) {
        if (depth <= depthStops[i][0]) {
          const [d0, c0] = depthStops[i - 1];
          const [d1, c1] = depthStops[i];
          const t = (depth - d0) / (d1 - d0);
          return `rgb(${Math.round(c0[0] + (c1[0] - c0[0]) * t)}, ${Math.round(
            c0[1] + (c1[1] - c0[1]) * t,
          )}, ${Math.round(c0[2] + (c1[2] - c0[2]) * t)})`;
        }
      }
      return 'rgb(1, 103, 124)';
    };

    const depths = [
      0, 20, 40, 64, 90, 120, 155, 190, 230, 275, 325, 380, 440, 510, 590, 680,
      780, 900,
    ];
    for (let i = 1; i < depths.length; i++) {
      ctx.fillStyle = colorAt((depths[i - 1] + depths[i]) / 2);
      // +4px overlap into the next band (and the first band starts 4px
      // under the wet sand): no hairline gaps along the shared edges.
      const start = i === 1 ? depths[i - 1] - 4 : depths[i - 1];
      ctx.fill(band(start, depths[i] + 4));
    }

    // Foam shapes lifted from the sheet, scattered so no repeating pattern
    // emerges across the bay. Clustered toward the shore, thinning with depth.
    const waterPath = band(0, height + 400);
    ctx.save();
    ctx.clip(waterPath);
    const foamRng = new RNG(0xf0a3);
    for (let i = 0; i < 1500; i++) {
      const x = foamRng.float(0, width);
      const shore = shoreAt(x);
      const t = foamRng.float(0, 1);
      const depth = 5 + t * t * 560;
      const y = shore + depth;
      if (y >= height) continue;
      const stamp = this.waterBubbles[foamRng.int(0, 3)];
      if (!stamp) continue;
      const scale = foamRng.float(0.55, 1.2);
      const alpha = foamRng.float(0.16, 0.46) * clamp(1 - depth / 720, 0.2, 1);
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(foamRng.float(-0.6, 0.6));
      ctx.globalAlpha = alpha;
      ctx.drawImage(stamp, -16 * scale, -16 * scale, 32 * scale, 32 * scale);
      ctx.restore();
    }
    ctx.restore();

    // Faint wave bands at fixed depths.
    ctx.strokeStyle = 'rgba(189, 244, 242, 0.16)';
    ctx.lineWidth = 1;
    for (const depth of [30, 54, 88]) {
      const path = new Path2D();
      path.moveTo(0, shoreAt(0) + depth);
      for (let x = 4; x <= width; x += 4) {
        const y = shoreAt(x) + depth + Math.sin(x * 0.035 + depth) * 1.6;
        path.lineTo(x, y);
      }
      ctx.stroke(path);
    }

    // Base surf edge as a FILLED band (not a 2px stroke): a stroke along
    // the fractional shore curve renders as torn white dashes/slivers
    // where its anti-aliased coverage varies along the slope; a filled
    // band has solid interior coverage and only soft AA edges.
    ctx.fillStyle = 'rgba(247, 250, 247, 0.55)';
    ctx.fill(band(-2, 3));

    // Sparse shell grit on the dry sand for close-up texture.
    const rng = new RNG(0xbeac4);
    for (let i = 0; i < 900; i++) {
      const x = rng.int(0, width - 1);
      const y = rng.int(0, Math.max(1, shoreAt(x) - 48));
      ctx.fillStyle = rng.chance(0.6)
        ? 'rgba(214, 190, 146, 0.34)'
        : 'rgba(255, 248, 226, 0.4)';
      ctx.fillRect(x, y, rng.chance(0.12) ? 2 : 1, 1);
    }

    this.beachOverlay = canvas;
  }

  /**
   * Mirror a material into a seamlessly repeating pattern of period
   * (2w-2)×(2h-2): the flipped copies SHARE the edge texels instead of
   * duplicating them. The old 64×64 version duplicated the edge row/col
   * at every tile boundary, which showed as faint horizontal/vertical
   * seam lines repeating across the sand.
   */
  mirrorCanvas(source) {
    const w = source.width;
    const h = source.height;
    const [canvas, ctx] = makeCanvas(2 * w - 2, 2 * h - 2);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(source, 0, 0);
    // Right strip: source cols 1..w-2 mirrored into x=w..2w-3.
    ctx.save();
    ctx.translate(2 * w - 2, 0);
    ctx.scale(-1, 1);
    ctx.drawImage(source, 1, 0, w - 2, h, 0, 0, w - 2, h);
    ctx.restore();
    // Bottom strip: source rows 1..h-2 mirrored into y=h..2h-3.
    ctx.save();
    ctx.translate(0, 2 * h - 2);
    ctx.scale(1, -1);
    ctx.drawImage(source, 0, 1, w, h - 2, 0, 0, w, h - 2);
    ctx.restore();
    // Corner: both axes.
    ctx.save();
    ctx.translate(2 * w - 2, 2 * h - 2);
    ctx.scale(-1, -1);
    ctx.drawImage(source, 1, 1, w - 2, h - 2, 0, 0, w - 2, h - 2);
    ctx.restore();
    return canvas;
  }

  /**
   * Smooth, organic shoreline height at a world x pixel. The raw tile-row
   * coastline only changes in whole tiles, so it is resampled at 1 px and
   * gently blurred; otherwise the sand bands and surf read as a staircase.
   */
  buildShoreCurve() {
    const { shoreline, width, tileSize } = this.world;
    if (!shoreline) return;

    const total = width * tileSize;
    const raw = new Float32Array(total);
    for (let px = 0; px < total; px++) {
      const tx = px / tileSize;
      const x0 = Math.min(width - 1, Math.max(0, Math.floor(tx)));
      const x1 = Math.min(width - 1, x0 + 1);
      const t = tx - x0;
      const a = shoreline[x0] || shoreline[x1] || 0;
      const b = shoreline[x1] || a;
      raw[px] = (a + (b - a) * t) * tileSize;
    }

    const radius = 22;
    const window = radius * 2;
    const curve = new Float32Array(total);
    let sum = 0;
    for (let i = 0; i < window; i++) {
      sum += raw[clamp(i - radius, 0, total - 1)];
    }
    for (let px = 0; px < total; px++) {
      const average = sum / window;
      // A couple of incommensurate ripples break up the remaining straight
      // runs without making the coast look artificially wavy.
      curve[px] =
        average +
        Math.sin(px * 0.017) * 2.2 +
        Math.sin(px * 0.043 + 1.7) * 1.1;
      sum -= raw[clamp(px - radius, 0, total - 1)];
      sum += raw[clamp(px + radius, 0, total - 1)];
    }

    this.shoreCurve = curve;
  }

  /** Smooth (sub-tile) shoreline height at a world x pixel. */
  shoreYAt(px) {
    if (this.shoreCurve) {
      const index = clamp(Math.round(px), 0, this.shoreCurve.length - 1);
      return this.shoreCurve[index];
    }
    const { shoreline, width, tileSize } = this.world;
    if (!shoreline) return 0;
    const tx = clamp(px / tileSize, 0, width - 1);
    const x0 = Math.floor(tx);
    const x1 = Math.min(width - 1, x0 + 1);
    const t = tx - x0;
    const a = shoreline[x0] || shoreline[x1] || 0;
    const b = shoreline[x1] || a;
    return (a + (b - a) * t) * tileSize;
  }

  getTile(type, variant, zoneId = 0) {
    const animate = type === TileType.WATER;
    const v = animate ? variant % 4 : variant;
    const key = `${type}:${v}:${zoneId}`;
    let tile = this.cache.get(key);
    if (!tile) {
      tile = this.createTile(type, variant, zoneId);
      this.cache.set(key, tile);
    }
    return tile;
  }

  createTile(type, variant, zoneId) {
    switch (type) {
      case TileType.GRASS:
        return this.fromTexture('grass', GRASS_INDICES[variant % GRASS_INDICES.length]);
      case TileType.SAND:
        return this.createSand(variant);
      case TileType.WATER:
        return this.createWater(variant);
      case TileType.ROAD:
        // Classic Expansion: variant 7 marks a rail level-crossing road tile.
        return variant === 7 ? this.createRailCrossing() : this.createAsphalt(variant % 4, false);
      case TileType.RAIL:
        return this.createRailTrack(variant);
      case TileType.PARKING:
        return this.createAsphalt(variant % 4, true);
      case TileType.SIDEWALK:
        return this.createSidewalk(variant);
      case TileType.PLAZA:
        return this.createPlaza(zoneId, variant);
      case TileType.DIRT:
        return this.fromTexture('dirt', DIRT_INDICES[variant % DIRT_INDICES.length]);
      case TileType.WOOD:
        return this.createWood(variant);
      case TileType.PARK_PATH:
        return this.createParkPath(variant);
      case TileType.FIELD:
        return this.createField(variant);
      case TileType.BUILDING:
        return this.createFallback('#3d3f44');
      default:
        return this.createFallback('#355a3a');
    }
  }

  fromTexture(category, index) {
    const image = this.textureSets[category]?.[index];
    const [canvas, ctx] = makeCanvas(32, 32);
    if (image) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(image, 0, 0, 32, 32);
    } else {
      ctx.fillStyle = '#4f7a3f';
      ctx.fillRect(0, 0, 32, 32);
    }
    return canvas;
  }

  /** `variant` carries the water depth tier set by the generator. */
  createWater(variant) {
    const frame =
      this.waterFramesFor(variant)[0] ||
      this.packWaterFrames[0];
    const [canvas, ctx] = makeCanvas(32, 32);
    if (frame) {
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(frame, 0, 0, 32, 32);
    } else {
      ctx.fillStyle = '#12a7ae';
      ctx.fillRect(0, 0, 32, 32);
      ctx.fillStyle = '#46b9bf';
      ctx.fillRect(0, 8, 32, 2);
      ctx.fillRect(0, 22, 32, 2);
    }
    return canvas;
  }

  createSand(variant) {
    const pick = (set) => set[((variant % set.length) + set.length) % set.length];

    if (this.sandDry.length) {
      if (variant >= 200) return pick(this.sandPebble);
      if (variant >= 100) return pick(this.sandWet);
      return pick(this.sandDry);
    }

    // Fallback if the beach strip is unavailable.
    const base = this.textureSets.sand?.[variant % 4] || null;
    const [canvas, ctx] = makeCanvas(32, 32);
    if (base) ctx.drawImage(base, 0, 0, 32, 32);
    else {
      ctx.fillStyle = '#c7ae77';
      ctx.fillRect(0, 0, 32, 32);
    }
    return canvas;
  }

  /** Clean timber planks; odd variants run vertically, even horizontally. */
  createWood(variant) {
    const [canvas, ctx] = makeCanvas(32, 32);
    const tones = ['#c49b6d', '#bb9163', '#cba578', '#bf9567'];
    const vertical = variant % 2 === 1;
    const rng = new RNG(0x60d5 + variant * 431);

    ctx.fillStyle = tones[variant % tones.length];
    ctx.fillRect(0, 0, 32, 32);

    for (let i = 0; i < 32; i += 8) {
      ctx.fillStyle = 'rgba(92, 61, 35, 0.5)';
      if (vertical) ctx.fillRect(i, 0, 1, 32);
      else ctx.fillRect(0, i, 32, 1);
      ctx.fillStyle = 'rgba(255, 235, 200, 0.1)';
      if (vertical) ctx.fillRect(i + 1, 0, 1, 32);
      else ctx.fillRect(0, i + 1, 32, 1);
    }

    for (let i = 0; i < 30; i++) {
      ctx.fillStyle = rng.chance(0.5)
        ? 'rgba(96, 64, 38, 0.14)'
        : 'rgba(255, 232, 192, 0.12)';
      if (vertical) {
        ctx.fillRect(rng.int(0, 31), rng.int(0, 31), 1, rng.int(1, 4));
      } else {
        ctx.fillRect(rng.int(0, 31), rng.int(0, 31), rng.int(1, 4), 1);
      }
    }

    // Staggered plank ends so the repeats do not line up.
    for (let row = 0; row < 4; row++) {
      const offset = ((row * 13 + variant * 7) % 28) + 2;
      ctx.fillStyle = 'rgba(92, 61, 35, 0.4)';
      if (vertical) ctx.fillRect(row * 8, offset, 1, 5);
      else ctx.fillRect(offset, row * 8, 5, 1);
    }

    ctx.fillStyle = 'rgba(70, 48, 30, 0.45)';
    for (let i = 0; i < 32; i += 8) {
      if (vertical) {
        ctx.fillRect(i + 3, 3, 1, 1);
        ctx.fillRect(i + 3, 29, 1, 1);
      } else {
        ctx.fillRect(3, i + 3, 1, 1);
        ctx.fillRect(29, i + 3, 1, 1);
      }
    }
    return canvas;
  }

  createSidewalk(variant) {
    const [canvas, ctx] = makeCanvas(32, 32);
    const tone = variant % 4;
    const bases = ['#9a978b', '#959287', '#9d998d', '#918e83'];
    const rng = new RNG(0x51de + tone * 733);
    ctx.fillStyle = bases[tone];
    ctx.fillRect(0, 0, 32, 32);

    // Fine aggregate speckle.
    for (let i = 0; i < 42; i++) {
      ctx.fillStyle = rng.chance(0.5)
        ? 'rgba(62, 64, 58, 0.12)'
        : 'rgba(248, 244, 226, 0.10)';
      ctx.fillRect(rng.int(0, 31), rng.int(0, 31), 1, 1);
    }

    // Slab joints: dark seam on the top/left, highlight on the far edge.
    ctx.fillStyle = 'rgba(52, 54, 50, 0.24)';
    ctx.fillRect(0, 0, 32, 1);
    ctx.fillRect(0, 0, 1, 32);
    ctx.fillStyle = 'rgba(244, 240, 224, 0.14)';
    ctx.fillRect(0, 31, 32, 1);
    ctx.fillRect(31, 0, 1, 32);

    if (tone === 2) {
      ctx.fillStyle = 'rgba(58, 58, 52, 0.16)';
      ctx.fillRect(12, 0, 1, 9);
      ctx.fillRect(13, 9, 1, 5);
    }
    return canvas;
  }

  createPlaza(zoneId, variant) {
    const [canvas, ctx] = makeCanvas(32, 32);
    let bases;
    if (zoneId === Zone.ENTERTAINMENT || zoneId === Zone.BEACH) {
      bases = ['#a38674', '#9d806e', '#aa8d7b', '#987b6a'];
    } else if (zoneId === Zone.INDUSTRIAL) {
      bases = ['#77786f', '#7c7d73', '#72736a', '#808177'];
    } else {
      bases = ['#8b8c82', '#878880', '#8f9086', '#84857b'];
    }
    const tone = variant % 4;
    const rng = new RNG(0x9a51 + tone * 619 + zoneId * 37);
    ctx.fillStyle = bases[tone];
    ctx.fillRect(0, 0, 32, 32);

    for (let i = 0; i < 26; i++) {
      ctx.fillStyle = rng.chance(0.5)
        ? 'rgba(52, 54, 49, 0.10)'
        : 'rgba(244, 238, 220, 0.07)';
      ctx.fillRect(rng.int(0, 31), rng.int(0, 31), 1, 1);
    }

    // 16px pavers.
    ctx.fillStyle = 'rgba(44, 46, 42, 0.13)';
    ctx.fillRect(0, 0, 32, 1);
    ctx.fillRect(0, 16, 32, 1);
    ctx.fillRect(0, 0, 1, 32);
    ctx.fillRect(16, 0, 1, 32);
    ctx.fillStyle = 'rgba(248, 244, 228, 0.06)';
    ctx.fillRect(1, 15, 15, 1);
    ctx.fillRect(17, 31, 15, 1);
    return canvas;
  }

  createParkPath(variant) {
    const [canvas, ctx] = makeCanvas(32, 32);
    const tone = variant % 4;
    const bases = ['#a08d65', '#9b8860', '#a5926a', '#97845d'];
    const rng = new RNG(0x7057 + tone * 431);
    ctx.fillStyle = bases[tone];
    ctx.fillRect(0, 0, 32, 32);

    for (let i = 0; i < 50; i++) {
      ctx.fillStyle = rng.chance(0.55)
        ? 'rgba(88, 72, 45, 0.18)'
        : 'rgba(222, 204, 160, 0.16)';
      const s = rng.chance(0.12) ? 2 : 1;
      ctx.fillRect(rng.int(0, 31), rng.int(0, 31), s, s);
    }
    ctx.fillStyle = 'rgba(72, 61, 40, 0.12)';
    ctx.fillRect(0, 0, 32, 1);
    ctx.fillRect(0, 0, 1, 32);
    return canvas;
  }

  createField(variant) {
    const [canvas, ctx] = makeCanvas(32, 32);
    const stripe = variant % 2 === 0;
    ctx.fillStyle = stripe ? '#3f6c34' : '#47783a';
    ctx.fillRect(0, 0, 32, 32);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.fillRect(0, 0, 32, 16);
    const rng = new RNG(117 + variant);
    for (let i = 0; i < 18; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(28, 64, 28, 0.3)' : 'rgba(125, 170, 85, 0.25)';
      ctx.fillRect(rng.int(0, 30), rng.int(0, 30), 1, 1);
    }
    return canvas;
  }

  createAsphalt(variant, parking) {
    const [canvas, ctx] = makeCanvas(32, 32);
    const rng = new RNG(0x51ab + variant * 97 + (parking ? 500 : 0));
    ctx.fillStyle = parking ? '#3b3d43' : '#3d4047';
    ctx.fillRect(0, 0, 32, 32);

    // Speckled aggregate.
    for (let i = 0; i < 46; i++) {
      const light = rng.chance(0.5);
      ctx.fillStyle = light ? 'rgba(110, 114, 122, 0.36)' : 'rgba(36, 38, 43, 0.55)';
      const s = rng.chance(0.15) ? 2 : 1;
      ctx.fillRect(rng.int(0, 30), rng.int(0, 30), s, s);
    }

    // A few faint cracks / tar seams.
    if (variant === 0 || variant === 3) {
      ctx.strokeStyle = 'rgba(28, 30, 34, 0.5)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      const sx = rng.int(3, 28);
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx + rng.int(-4, 4), 11);
      ctx.lineTo(sx + rng.int(-6, 6), 23);
      ctx.lineTo(sx + rng.int(-4, 4), 32);
      ctx.stroke();
    }
    if (variant === 1) {
      ctx.fillStyle = 'rgba(74, 77, 84, 0.65)';
      ctx.fillRect(3, 21, 14, 7);
      ctx.fillStyle = 'rgba(38, 40, 45, 0.55)';
      ctx.fillRect(3, 27, 14, 1);
    }
    return canvas;
  }

  /** Classic Expansion rail track tile (east-west line): ballast, sleepers, twin rails. */
  createRailTrack(variant) {
    const [canvas, ctx] = makeCanvas(32, 32);
    const rng = new RNG(0xaa11 + variant * 131);
    ctx.fillStyle = '#5b564c';
    ctx.fillRect(0, 0, 32, 32);
    for (let i = 0; i < 40; i++) {
      ctx.fillStyle = rng.chance(0.5) ? 'rgba(120,112,96,0.5)' : 'rgba(52,48,40,0.5)';
      ctx.fillRect(rng.int(0, 31), rng.int(0, 31), rng.chance(0.2) ? 2 : 1, 1);
    }
    // Sleepers (vertical ties) every 8px — variant shifts the phase.
    const off = variant % 2 ? 4 : 0;
    ctx.fillStyle = '#6d4c2f';
    for (let x = off; x < 32; x += 8) ctx.fillRect(x, 3, 4, 26);
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (let x = off; x < 32; x += 8) ctx.fillRect(x + 3, 3, 1, 26);
    // Rails: dark bed, steel top, bright glint.
    for (const y of [10, 20]) {
      ctx.fillStyle = '#2e2c28';
      ctx.fillRect(0, y, 32, 4);
      ctx.fillStyle = '#9aa0a6';
      ctx.fillRect(0, y + 1, 32, 2);
      ctx.fillStyle = '#d7dde2';
      ctx.fillRect(0, y + 1, 32, 1);
    }
    return canvas;
  }

  /** Level crossing: asphalt with the twin rails + sleepers painted across. */
  createRailCrossing() {
    const base = this.createAsphalt(0, false);
    const [canvas, ctx] = makeCanvas(32, 32);
    ctx.drawImage(base, 0, 0);
    ctx.fillStyle = '#6d4c2f';
    for (let x = 0; x < 32; x += 8) ctx.fillRect(x, 8, 4, 16);
    for (const y of [10, 20]) {
      ctx.fillStyle = '#2e2c28';
      ctx.fillRect(0, y, 32, 4);
      ctx.fillStyle = '#aeb6bd';
      ctx.fillRect(0, y + 1, 32, 2);
    }
    ctx.fillStyle = 'rgba(255,210,60,0.85)';
    ctx.fillRect(0, 0, 32, 2);
    ctx.fillRect(0, 30, 32, 2);
    return canvas;
  }

  createFallback(color) {
    const [canvas, ctx] = makeCanvas(32, 32);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, 32, 32);
    return canvas;
  }

  waterFramesFor(variant) {
    if (this.waterTiers.length) {
      if (variant <= 0) return this.waterTiers[0];
      if (variant === 1) return this.waterTiers[1];
      return this.waterTiers[2];
    }
    return this.packWaterFrames;
  }

  getWaterFrame(time, tx, ty, variant = 0) {
    const frames = this.waterFramesFor(variant);
    if (!frames.length) return null;
    // Slow, desynchronised shimmer so the surf breathes rather than flickers.
    const frame =
      Math.floor(time * 0.9 + (tx * 0.09 + ty * 0.13)) % frames.length;
    return frames[(frame + frames.length) % frames.length];
  }

  /* ------------------------------------------------------- road overlays --- */
  buildRoadOverlays() {
    const { width, height, terrain } = this.world;
    const road = (x, y) =>
      x >= 0 && y >= 0 && x < width && y < height && terrain[y * width + x] === TileType.ROAD;

    const run = (x, y, dx, dy) => {
      let n = 0;
      let cx = x + dx;
      let cy = y + dy;
      while (road(cx, cy)) {
        n++;
        cx += dx;
        cy += dy;
      }
      return n;
    };

    // Lane dashes, one short dash per tile so they line up across the world.
    for (let y = 1; y < height - 1; y++) {
      for (let x = 1; x < width - 1; x++) {
        if (!road(x, y)) continue;
        const hRun = 1 + run(x, y, -1, 0) + run(x, y, 1, 0);
        const vRun = 1 + run(x, y, 0, -1) + run(x, y, 0, 1);

        if (hRun > 4 && vRun <= 3) {
          let top = y;
          while (road(x, top - 1)) top--;
          const isCenter =
            vRun % 2 === 1
              ? y === top + Math.floor(vRun / 2)
              : y === top + vRun / 2 - 1;
          if (isCenter) {
            const centerY = (top + vRun / 2) * 32;
            const dash = { x: x * 32 + 7, y: centerY - 1, w: 18, h: 3 };
            if (!this.nearIntersection(dash.x + 9, dash.y + 1, 20)) {
              this.laneDashes.push(dash);
            }
          }
        } else if (vRun > 4 && hRun <= 3) {
          let left = x;
          while (road(left - 1, y)) left--;
          const isCenter =
            hRun % 2 === 1
              ? x === left + Math.floor(hRun / 2)
              : x === left + hRun / 2 - 1;
          if (isCenter) {
            const centerX = (left + hRun / 2) * 32;
            const dash = { x: centerX - 1, y: y * 32 + 7, w: 3, h: 18 };
            if (!this.nearIntersection(dash.x + 1, dash.y + 9, 20)) {
              this.laneDashes.push(dash);
            }
          }
        }
      }
    }

    // Zebra crossings on each side of each intersection that has a road.
    for (const inter of this.world.intersections) {
      const px = inter.x * 32;
      const py = inter.y * 32;
      const pw = inter.w * 32;
      const ph = inter.h * 32;
      const band = 14;
      const inset = 4;

      if (inter.sides.top) {
        for (let x = px + inset; x < px + pw - inset; x += 16) {
          this.crosswalks.push({ x, y: py + 4, w: 7, h: band });
        }
      }
      if (inter.sides.bottom) {
        for (let x = px + inset; x < px + pw - inset; x += 16) {
          this.crosswalks.push({ x, y: py + ph - band - 4, w: 7, h: band });
        }
      }
      if (inter.sides.left) {
        for (let y = py + inset; y < py + ph - inset; y += 16) {
          this.crosswalks.push({ x: px + 4, y, w: band, h: 7 });
        }
      }
      if (inter.sides.right) {
        for (let y = py + inset; y < py + ph - inset; y += 16) {
          this.crosswalks.push({ x: px + pw - band - 4, y, w: band, h: 7 });
        }
      }
    }
  }

  nearIntersection(wx, wy, margin) {
    for (const inter of this.world.intersections) {
      const x = inter.x * 32 - margin;
      const y = inter.y * 32 - margin;
      const w = inter.w * 32 + margin * 2;
      const h = inter.h * 32 + margin * 2;
      if (wx >= x && wx <= x + w && wy >= y && wy <= y + h) return true;
    }
    return false;
  }

  /* ---------------------------------------------------- parking overlays --- */
  buildParkingOverlays() {
    for (const lot of this.world.parkingLots) {
      const w = lot.w * 32;
      const h = lot.h * 32;
      const [canvas, ctx] = makeCanvas(w, h);
      ctx.imageSmoothingEnabled = false;

      const line = 'rgba(228, 228, 208, 0.38)';
      const lineDim = 'rgba(228, 228, 208, 0.22)';
      ctx.strokeStyle = line;
      ctx.lineWidth = 2;

      // Perimeter curb.
      ctx.strokeStyle = lineDim;
      ctx.strokeRect(6, 6, w - 12, h - 12);

      ctx.strokeStyle = line;
      if (lot.orientation === 'horizontal' && h >= 200) {
        const aisle = h / 2;
        const stallW = 64;
        const depth = 76;
        for (let x = 18; x < w - 18; x += stallW) {
          ctx.beginPath();
          ctx.moveTo(x, 12);
          ctx.lineTo(x, aisle - 14);
          ctx.moveTo(x, aisle + 14);
          ctx.lineTo(x, h - 12);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(10, aisle - 14);
        ctx.lineTo(w - 10, aisle - 14);
        ctx.moveTo(10, aisle + 14);
        ctx.lineTo(w - 10, aisle + 14);
        ctx.stroke();

        // Direction arrows in the aisle.
        drawArrow(ctx, w * 0.32, aisle, 1, 0);
        drawArrow(ctx, w * 0.68, aisle, -1, 0);
      } else if (lot.orientation === 'vertical' && w >= 200) {
        const aisle = w / 2;
        const stallH = 64;
        for (let y = 18; y < h - 18; y += stallH) {
          ctx.beginPath();
          ctx.moveTo(12, y);
          ctx.lineTo(aisle - 14, y);
          ctx.moveTo(aisle + 14, y);
          ctx.lineTo(w - 12, y);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.moveTo(aisle - 14, 10);
        ctx.lineTo(aisle - 14, h - 10);
        ctx.moveTo(aisle + 14, 10);
        ctx.lineTo(aisle + 14, h - 10);
        ctx.stroke();
        drawArrow(ctx, aisle, h * 0.32, 0, 1);
        drawArrow(ctx, aisle, h * 0.68, 0, -1);
      } else {
        // Compact lot: simple grid of stalls.
        for (let x = 20; x < w - 20; x += 56) {
          ctx.beginPath();
          ctx.moveTo(x, 12);
          ctx.lineTo(x, h - 12);
          ctx.stroke();
        }
      }

      // P marking.
      ctx.fillStyle = 'rgba(220, 225, 214, 0.4)';
      ctx.font = 'bold 32px monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('P', w / 2, h / 2 - (lot.orientation === 'horizontal' ? 40 : 0));

      this.parkingOverlays.set(lot, canvas);
    }
  }

  getParkingOverlay(lot) {
    return this.parkingOverlays.get(lot) || null;
  }

  getRoofTexture(palette) {
    const key = `${palette.texture.category}:${palette.texture.index}:${palette.roof}`;
    let canvas = this.roofCache.get(key);
    if (canvas) return canvas;
    const base = this.textureSets[palette.texture.category]?.[palette.texture.index];
    const entry = makeCanvas(32, 32);
    canvas = entry[0];
    const ctx = entry[1];
    ctx.imageSmoothingEnabled = false;
    if (base) {
      ctx.drawImage(base, 0, 0, 32, 32);
    } else {
      ctx.fillStyle = palette.roof;
      ctx.fillRect(0, 0, 32, 32);
    }
    ctx.globalCompositeOperation = 'source-atop';
    ctx.fillStyle = palette.roof;
    ctx.globalAlpha = 0.34;
    ctx.fillRect(0, 0, 32, 32);
    ctx.globalAlpha = 1;
    this.roofCache.set(key, canvas);
    return canvas;
  }
}

function makeCanvas(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(w));
  canvas.height = Math.max(1, Math.floor(h));
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return [canvas, ctx];
}

function drawArrow(ctx, cx, cy, dx, dy) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(Math.atan2(dy, dx));
  ctx.fillStyle = 'rgba(228, 228, 208, 0.28)';
  ctx.beginPath();
  ctx.moveTo(11, 0);
  ctx.lineTo(-7, -8);
  ctx.lineTo(-7, 8);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
