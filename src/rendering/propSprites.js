/**
 * Sprite access for props. Loaded textures (trees, palms, vehicles) pass
 * straight through; everything else is generated once as crisp pixel art on
 * offscreen canvases. Replace any generated prop by adding a sprite override
 * in src/assets/assetManifest.js.
 */
export class PropSprites {
  constructor(assets) {
    this.assets = assets;
    this.cache = new Map();
  }

  get(prop) {
    const type = prop.type;

    if (type === 'tree') {
      const list = this.assets.spriteList('tree');
      const index = prop.variant % Math.max(1, list.length);
      const image = list[index];
      if (image) {
        return {
          image: this.getTreeImage(image, index),
          anchor: 'base',
          rotatable: false,
        };
      }
      return { image: this.getCached('fallbackTree', 0), anchor: 'base', rotatable: false };
    }
    if (type === 'palm') {
      const list = this.assets.spriteList('palms');
      const image = list[prop.variant % Math.max(1, list.length)];
      if (image) return { image, anchor: 'base', rotatable: false };
      return { image: this.getCached('fallbackPalm', 0), anchor: 'base', rotatable: false };
    }
    if (type === 'parkedCar') {
      const list = this.assets.spriteList('cars');
      const image = list[prop.variant % Math.max(1, list.length)];
      return {
        image: image || this.getCached('fallbackCar', prop.variant),
        anchor: 'center',
        rotatable: true,
      };
    }
    if (type === 'truck') {
      const image = this.assets.sprite('truck');
      return {
        image: image || this.getCached('fallbackTruck', 0),
        anchor: 'center',
        rotatable: true,
      };
    }
    if (type === 'boat') {
      const image = this.assets.sprite('boat');
      return {
        image: image || this.getCached('fallbackBoat', 0),
        anchor: 'center',
        rotatable: true,
      };
    }

    const key = `${type}:${prop.variant}:${prop.label || ''}`;
    let image = this.cache.get(key);
    if (!image) {
      image = this.generate(prop);
      this.cache.set(key, image);
    }
    return {
      image,
      anchor: prop.anchor === 'center' ? 'center' : 'base',
      rotatable: type === 'towel',
    };
  }

  getPlayerCar() {
    const image = this.assets.sprite('playerCar');
    return image || this.getCached('fallbackPlayerCar', 0);
  }

  getCached(type, variant) {
    const key = `${type}:${variant}`;
    let image = this.cache.get(key);
    if (!image) {
      image = this.generate({ type, variant, label: null });
      this.cache.set(key, image);
    }
    return image;
  }

  /**
   * The bundled Blackland tree pack is autumn-toned. Recolour the canopy to
   * green once at load so the city reads as a leafy summer city. The original
   * PNG files on disk are untouched, and replacing the manifest entry with a
   * green tree pack simply removes the need for this pass.
   */
  getTreeImage(image, variant) {
    const key = `tree-green:${variant}:${image.src}`;
    let processed = this.cache.get(key);
    if (!processed) {
      processed = greenifyTree(image, variant);
      this.cache.set(key, processed);
    }
    return processed;
  }

  generate(prop) {
    switch (prop.type) {
      case 'lamp':
        return makeLamp(prop.variant);
      case 'trafficLight':
        return makeTrafficLight();
      case 'bench':
        return makeBench();
      case 'hydrant':
        return makeHydrant();
      case 'parasol':
        return makeParasol(prop.variant);
      case 'fountain':
        return makeFountain();
      case 'container':
        return makeContainer(prop.variant);
      case 'crate':
        return makeCrate(prop.variant);
      case 'barrel':
        return makeBarrel(prop.variant);
      case 'marketStall':
        return makeMarketStall(prop.variant);
      case 'planter':
        return makePlanter(prop.variant);
      case 'billboard':
        return makeBillboard(prop.label || 'CITY LIFE', prop.variant);
      case 'sign':
        return makeSign(prop.label || 'CITY LIFE', prop.variant);
      case 'busStop':
        // Classic Expansion: sliced shelter art when loaded, else procedural.
        return makeBusStopWithArt(this.assets ? this.assets.sprite('busShelter') : null);
      case 'lifeguard':
        return makeLifeguard();
      case 'towel':
        return makeTowel(prop.variant);
      case 'lily':
        return makeLily(prop.variant);
      case 'rock':
        return makeRock(prop.variant);
      case 'swings':
        return makeSwings();
      case 'slide':
        return makeSlide();
      case 'sandbox':
        return makeSandbox();
      case 'fallbackTree':
        return makeFallbackTree();
      case 'fallbackPalm':
        return makeFallbackPalm();
      case 'fallbackCar':
        return makeFallbackCar('#2f6fb2', prop.variant);
      case 'fallbackPlayerCar':
        return makeFallbackCar('#c8402e', 0);
      case 'fallbackTruck':
        return makeTruckFallback();
      case 'fallbackBoat':
        return makeBoatFallback();
      default:
        return makeCrate(0);
    }
  }
}

/* ------------------------------------------------------------- helpers --- */
function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  ctx.imageSmoothingEnabled = false;
  return [c, ctx];
}

function px(ctx, color, x, y, w = 1, h = 1) {
  ctx.fillStyle = color;
  ctx.fillRect(x, y, w, h);
}

function outlineRect(ctx, color, x, y, w, h) {
  px(ctx, color, x, y, w, 1);
  px(ctx, color, x, y + h - 1, w, 1);
  px(ctx, color, x, y, 1, h);
  px(ctx, color, x + w - 1, y, 1, h);
}

function pixelDisc(ctx, cx, cy, r, color) {
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r + r * 0.5) {
        px(ctx, color, cx + x, cy + y, 1, 1);
      }
    }
  }
}

function pixelRing(ctx, cx, cy, r, thickness, color) {
  const inner = (r - thickness) * (r - thickness);
  const outer = r * r + r * 0.5;
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = x * x + y * y;
      if (d <= outer && d >= inner) px(ctx, color, cx + x, cy + y, 1, 1);
    }
  }
}

/* ----------------------------------------------------------------- lamp --- */
function makeLamp(variant) {
  const [c, ctx] = canvas(20, 58);
  const palette =
    variant === 3
      ? { pole: '#2f5f5a', poleL: '#4f8f86', head: '#ffe9a8', glow: 'rgba(255, 233, 168, 0.35)' }
      : variant === 2
        ? { pole: '#454b56', poleL: '#6e7582', head: '#ffe4a1', glow: 'rgba(255, 228, 161, 0.28)' }
        : { pole: '#3a3f48', poleL: '#656b76', head: '#ffe7a8', glow: 'rgba(255, 231, 168, 0.32)' };

  px(ctx, 'rgba(0,0,0,0.22)', 4, 55, 12, 3);
  px(ctx, '#20242b', 7, 52, 6, 4);
  px(ctx, '#3b404a', 8, 51, 4, 2);
  px(ctx, palette.pole, 9, 16, 3, 36);
  px(ctx, palette.poleL, 9, 16, 1, 34);
  px(ctx, palette.pole, 10, 11, 6, 3);
  px(ctx, palette.poleL, 11, 11, 4, 1);
  px(ctx, '#20242b', 14, 9, 5, 4);
  px(ctx, palette.head, 15, 9, 3, 3);
  px(ctx, '#fff8dc', 16, 10, 1, 1);
  // soft glow pixels
  const g = palette.glow;
  px(ctx, g, 13, 8, 6, 1);
  px(ctx, g, 18, 9, 1, 4);
  return c;
}

/* --------------------------------------------------------- traffic light --- */
function makeTrafficLight() {
  const [c, ctx] = canvas(14, 46);
  px(ctx, 'rgba(0,0,0,0.25)', 3, 42, 8, 3);
  px(ctx, '#20242b', 6, 34, 2, 10);
  px(ctx, '#282c34', 4, 3, 7, 15);
  outlineRect(ctx, '#111318', 4, 3, 7, 15);
  px(ctx, '#ff5a4a', 6, 5, 3, 3);
  px(ctx, '#ffcf5c', 6, 9, 3, 3);
  px(ctx, '#4fd78a', 6, 13, 3, 3);
  px(ctx, '#111318', 4, 18, 7, 4);
  return c;
}

/* ---------------------------------------------------------------- bench --- */
function makeBench() {
  const [c, ctx] = canvas(38, 20);
  px(ctx, 'rgba(0,0,0,0.2)', 3, 16, 32, 4);
  px(ctx, '#3b2d21', 2, 4, 34, 3);
  px(ctx, '#8c6138', 3, 5, 32, 2);
  px(ctx, '#a8794b', 4, 8, 30, 4);
  px(ctx, '#7d5733', 4, 12, 30, 2);
  px(ctx, '#5b3e26', 6, 14, 3, 4);
  px(ctx, '#5b3e26', 29, 14, 3, 4);
  px(ctx, '#c29460', 10, 9, 10, 1);
  return c;
}

/* --------------------------------------------------------------- hydrant --- */
function makeHydrant() {
  const [c, ctx] = canvas(12, 20);
  px(ctx, 'rgba(0,0,0,0.2)', 2, 17, 8, 2);
  px(ctx, '#20242b', 4, 15, 4, 4);
  px(ctx, '#c23a2e', 3, 6, 6, 10);
  px(ctx, '#e8654f', 4, 7, 3, 8);
  px(ctx, '#ffd8a8', 5, 4, 2, 2);
  px(ctx, '#8e2a20', 2, 9, 2, 2);
  px(ctx, '#8e2a20', 8, 9, 2, 2);
  return c;
}

/* -------------------------------------------------------------- parasol --- */
function makeParasol(variant) {
  const [c, ctx] = canvas(48, 48);
  const palettes = [
    ['#d85b4b', '#f4e7d0'],
    ['#3f9a8e', '#f4e7d0'],
    ['#e0b34c', '#f4e7d0'],
    ['#8a6fae', '#f4e7d0'],
    ['#e07f4f', '#f4e7d0'],
  ];
  const [a, b] = palettes[variant % palettes.length];
  const cx = 24;
  const cy = 22;
  const r = 20;

  px(ctx, 'rgba(0,0,0,0.18)', 13, 31, 23, 5);
  // canopy sectors, drawn as pixels so the edges stay crisp
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = x * x + y * y;
      if (d > r * r + r * 0.5) continue;
      if (d >= (r - 1) * (r - 1)) {
        px(ctx, '#6e5a4a', cx + x, cy + y);
        continue;
      }
      const angle = Math.atan2(y, x) + Math.PI;
      const sector = Math.floor(angle / (Math.PI / 4));
      px(ctx, sector % 2 === 0 ? a : b, cx + x, cy + y);
    }
  }
  pixelDisc(ctx, cx, cy, 3, '#6e5a4a');
  px(ctx, '#d9c9a6', cx - 1, cy + 22, 2, 22);
  px(ctx, '#8b7a60', cx, 42, 2, 4);
  return c;
}

/* -------------------------------------------------------------- fountain --- */
function makeFountain() {
  const [c, ctx] = canvas(100, 100);
  const cx = 50;
  const cy = 50;
  px(ctx, 'rgba(0,0,0,0.16)', 8, 82, 84, 9);
  pixelDisc(ctx, cx, cy, 45, '#6d6b5f');
  pixelDisc(ctx, cx, cy, 41, '#a9a68f');
  pixelDisc(ctx, cx, cy, 37, '#7f9fa2');
  pixelDisc(ctx, cx, cy, 33, '#4d87a0');
  pixelDisc(ctx, cx, cy, 30, '#3b7694');
  // Water highlights
  px(ctx, '#8fc7d6', 30, 38, 18, 2);
  px(ctx, '#8fc7d6', 24, 52, 12, 2);
  px(ctx, '#8fc7d6', 58, 58, 14, 2);
  px(ctx, '#b6e3e6', 44, 29, 8, 2);
  // Stone centre column
  pixelDisc(ctx, cx, cy, 7, '#6d6b5f');
  pixelDisc(ctx, cx, cy, 5, '#b9b39a');
  px(ctx, '#e8e3c9', cx - 2, cy - 2, 4, 4);
  // Spouts
  px(ctx, '#a9dbe4', cx - 14, cy - 12, 2, 6);
  px(ctx, '#a9dbe4', cx + 12, cy - 12, 2, 6);
  px(ctx, '#a9dbe4', cx - 12, cy + 10, 2, 6);
  px(ctx, '#a9dbe4', cx + 10, cy + 10, 2, 6);
  // Rim detail
  pixelRing(ctx, cx, cy, 42, 2, '#c5c0a7');
  return c;
}

/* ------------------------------------------------------------- container --- */
function makeContainer(variant) {
  const [c, ctx] = canvas(66, 34);
  const palettes = [
    ['#a8483f', '#7d2f2a', '#d06a5a'],
    ['#3f7fa8', '#2c5d7d', '#6aa6c9'],
    ['#3f8a72', '#2c6554', '#6ab29b'],
    ['#b9823f', '#8a5d29', '#d6a45c'],
    ['#7c6fa8', '#574d7d', '#a096c9'],
    ['#a8773f', '#7d5529', '#c99a5c'],
  ];
  const [mid, dark, light] = palettes[variant % palettes.length];
  px(ctx, 'rgba(0,0,0,0.2)', 4, 29, 58, 5);
  px(ctx, '#1f2126', 2, 5, 62, 24);
  px(ctx, mid, 3, 6, 60, 22);
  px(ctx, light, 4, 7, 58, 2);
  px(ctx, dark, 4, 25, 58, 2);
  for (let x = 7; x < 60; x += 6) {
    px(ctx, dark, x, 9, 1, 16);
    px(ctx, light, x + 1, 9, 1, 15);
  }
  px(ctx, '#e8e2c9', 22, 12, 19, 7);
  px(ctx, dark, 23, 13, 17, 1);
  px(ctx, dark, 23, 17, 17, 1);
  px(ctx, mid, 23, 15, 5, 1);
  px(ctx, mid, 30, 15, 5, 1);
  px(ctx, mid, 37, 15, 3, 1);
  // Door handle slats
  px(ctx, '#2a2c31', 54, 10, 4, 14);
  return c;
}

/* ----------------------------------------------------------------- crate --- */
function makeCrate(variant) {
  const [c, ctx] = canvas(26, 24);
  const wood = variant === 1 ? '#a07a45' : '#8a6238';
  const dark = '#5a3d22';
  const light = '#c09a63';
  px(ctx, 'rgba(0,0,0,0.2)', 3, 20, 20, 3);
  px(ctx, dark, 2, 3, 22, 18);
  px(ctx, wood, 3, 4, 20, 16);
  px(ctx, light, 4, 5, 18, 1);
  px(ctx, dark, 3, 10, 20, 1);
  px(ctx, light, 3, 11, 20, 1);
  px(ctx, dark, 3, 16, 20, 1);
  px(ctx, light, 6, 6, 1, 12);
  px(ctx, light, 19, 6, 1, 12);
  return c;
}

/* ---------------------------------------------------------------- barrel --- */
function makeBarrel(variant) {
  const [c, ctx] = canvas(20, 22);
  const color = variant === 1 ? '#3f7f73' : variant === 2 ? '#8a6b3f' : '#5f7fa0';
  px(ctx, 'rgba(0,0,0,0.2)', 3, 18, 14, 3);
  pixelDisc(ctx, 10, 10, 8, '#20242b');
  pixelDisc(ctx, 10, 9, 7, color);
  px(ctx, '#d7d9d2', 6, 4, 8, 1);
  px(ctx, '#20242b', 4, 9, 12, 1);
  px(ctx, '#20242b', 4, 14, 12, 1);
  px(ctx, 'rgba(255,255,255,0.18)', 6, 6, 2, 6);
  return c;
}

/* ---------------------------------------------------------- market stall --- */
function makeMarketStall(variant) {
  const [c, ctx] = canvas(58, 46);
  const palettes = [
    ['#d86a55', '#f2e4ca'],
    ['#3f9a8e', '#f2e4ca'],
    ['#e0b34c', '#f2e4ca'],
    ['#8a6fae', '#f2e4ca'],
  ];
  const [a, b] = palettes[variant % palettes.length];
  px(ctx, 'rgba(0,0,0,0.2)', 4, 40, 50, 5);
  px(ctx, '#3a2b20', 6, 18, 3, 24);
  px(ctx, '#3a2b20', 49, 18, 3, 24);
  // striped awning
  for (let i = 0; i < 9; i++) {
    px(ctx, i % 2 === 0 ? a : b, 3 + i * 6, 4, 6, 12);
  }
  px(ctx, '#1f2126', 2, 3, 54, 13);
  for (let i = 0; i < 9; i++) {
    px(ctx, i % 2 === 0 ? a : b, 4 + i * 6, 5, 6, 10);
  }
  px(ctx, a, 3, 16, 52, 2);
  // counter
  px(ctx, '#6d4d2f', 5, 24, 48, 13);
  px(ctx, '#9c7245', 6, 25, 46, 3);
  px(ctx, '#4b3320', 6, 35, 46, 1);
  px(ctx, '#d8b06a', 12, 27, 6, 5);
  px(ctx, '#c5533f', 23, 27, 6, 5);
  px(ctx, '#4a8c53', 34, 27, 6, 5);
  return c;
}

/* --------------------------------------------------------------- planter --- */
function makePlanter(variant) {
  const [c, ctx] = canvas(34, 26);
  const concrete = variant === 1 ? '#8f8b79' : '#a09a85';
  const dark = '#5e5a4e';
  px(ctx, 'rgba(0,0,0,0.18)', 3, 21, 28, 4);
  px(ctx, dark, 3, 8, 28, 16);
  px(ctx, concrete, 4, 9, 26, 14);
  px(ctx, '#c8c1a8', 5, 10, 24, 2);
  px(ctx, '#3f6434', 7, 3, 20, 8);
  px(ctx, '#5d8c48', 8, 2, 9, 5);
  px(ctx, '#6fa458', 18, 3, 7, 5);
  px(ctx, '#2e4c28', 10, 7, 14, 2);
  return c;
}

/* -------------------------------------------------------------- billboard --- */
function makeBillboard(label, variant) {
  const [c, ctx] = canvas(100, 78);
  const accents = ['#f0b34c', '#7fbd73', '#c59b62', '#d67f9f'];
  const accent = accents[variant % accents.length];
  px(ctx, 'rgba(0,0,0,0.2)', 10, 69, 80, 7);
  px(ctx, '#3a2b20', 20, 42, 5, 32);
  px(ctx, '#3a2b20', 75, 42, 5, 32);
  px(ctx, '#20242b', 5, 4, 90, 42);
  px(ctx, '#e9e3cf', 8, 7, 84, 36);
  px(ctx, accent, 8, 7, 84, 5);
  px(ctx, '#1b2027', 12, 16, 76, 21);
  ctx.fillStyle = '#f6f1dd';
  ctx.font = 'bold 12px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = String(label).toUpperCase();
  const size = text.length > 15 ? 9 : text.length > 11 ? 10 : 12;
  ctx.font = `bold ${size}px Consolas, monospace`;
  ctx.fillText(text, 50, 27);
  px(ctx, accent, 18, 36, 64, 2);
  px(ctx, '#565046', 6, 44, 90, 3);
  return c;
}

/* ------------------------------------------------------------------ sign --- */
function makeSign(label, variant) {
  const accents = ['#f0b34c', '#7fbd73', '#e2c06a', '#d67f9f'];
  const accent = accents[variant % accents.length];
  const [c, ctx] = canvas(86, 58);
  px(ctx, 'rgba(0,0,0,0.2)', 8, 50, 70, 5);
  px(ctx, '#3a2b20', 40, 26, 5, 30);
  px(ctx, '#20242b', 6, 3, 74, 28);
  px(ctx, '#6a5a3c', 8, 5, 70, 24);
  px(ctx, accent, 8, 5, 70, 4);
  ctx.fillStyle = '#fff6dc';
  ctx.font = 'bold 10px Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const text = String(label).toUpperCase();
  ctx.font = `bold ${text.length > 15 ? 8 : 10}px Consolas, monospace`;
  ctx.fillText(text, 43, 20);
  return c;
}

/* -------------------------------------------------------------- bus stop --- */

/** Compose the sliced shelter sprite with the procedural sign post. */
function makeBusStopWithArt(shelterImg) {
  if (!shelterImg) return makeBusStop();
  const [c, ctx] = canvas(74, 54);
  px(ctx, 'rgba(0,0,0,0.2)', 4, 48, 52, 4);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(shelterImg, 2, 8, 56, 32);
  // Sign post (keeps the stop readable at game scale).
  px(ctx, '#2f3b46', 63, 12, 3, 36);
  px(ctx, '#d9a32e', 58, 6, 12, 10);
  px(ctx, '#2b3138', 61, 9, 6, 4);
  return c;
}

function makeBusStop() {
  const [c, ctx] = canvas(54, 48);
  px(ctx, 'rgba(0,0,0,0.2)', 5, 43, 45, 4);
  px(ctx, '#2f3b46', 45, 12, 3, 33);
  px(ctx, '#d9a32e', 42, 11, 9, 9);
  px(ctx, '#2b3138', 39, 20, 3, 25);
  px(ctx, '#5a6a74', 4, 8, 38, 3);
  px(ctx, '#8fb1bd', 4, 7, 38, 2);
  px(ctx, 'rgba(154, 205, 218, 0.55)', 6, 11, 34, 24);
  px(ctx, '#3a4750', 6, 11, 2, 30);
  px(ctx, '#3a4750', 38, 11, 2, 30);
  px(ctx, '#6a5033', 10, 32, 24, 3);
  px(ctx, '#8c6a45', 10, 31, 24, 2);
  return c;
}

/* -------------------------------------------------------------- lifeguard --- */
function makeLifeguard() {
  const [c, ctx] = canvas(46, 62);
  px(ctx, 'rgba(0,0,0,0.2)', 7, 56, 33, 5);
  px(ctx, '#6b4a2f', 10, 33, 4, 24);
  px(ctx, '#6b4a2f', 33, 33, 4, 24);
  px(ctx, '#e0d8bd', 6, 22, 35, 13);
  px(ctx, '#f4ecd2', 7, 20, 33, 3);
  px(ctx, '#c23a2e', 8, 34, 29, 4);
  px(ctx, '#c23a2e', 7, 25, 33, 3);
  px(ctx, '#fff3d1', 9, 25, 3, 3);
  px(ctx, '#fff3d1', 16, 25, 3, 3);
  px(ctx, '#fff3d1', 23, 25, 3, 3);
  px(ctx, '#fff3d1', 30, 25, 3, 3);
  px(ctx, '#2a3138', 22, 9, 2, 12);
  px(ctx, '#ffcf5c', 24, 8, 8, 6);
  px(ctx, '#c23a2e', 24, 8, 8, 2);
  return c;
}

/* ---------------------------------------------------------------- towel --- */
function makeTowel(variant) {
  const [c, ctx] = canvas(22, 32);
  const palettes = [
    ['#d85b4b', '#f4e7d0'],
    ['#3f9a8e', '#f4e7d0'],
    ['#e0b34c', '#f4e7d0'],
    ['#8a6fae', '#f4e7d0'],
    ['#4a7fb5', '#f4e7d0'],
  ];
  const [a, b] = palettes[variant % palettes.length];
  px(ctx, '#8a7c63', 2, 3, 18, 26);
  px(ctx, a, 3, 4, 16, 24);
  px(ctx, b, 3, 9, 16, 3);
  px(ctx, b, 3, 19, 16, 3);
  px(ctx, 'rgba(255,255,255,0.25)', 4, 5, 12, 1);
  return c;
}

/* ----------------------------------------------------------------- lily --- */
function makeLily(variant) {
  const [c, ctx] = canvas(18, 12);
  pixelDisc(ctx, 9, 6, 6, '#3f7f3d');
  px(ctx, '#5fa050', 5, 4, 7, 2);
  px(ctx, '#5fa050', 4, 7, 6, 1);
  // notch
  px(ctx, '#2f5c82', 9, 6, 4, 3);
  if (variant === 0) {
    px(ctx, '#f2c0d0', 5, 4, 2, 2);
    px(ctx, '#fff0f6', 5, 4, 1, 1);
  }
  return c;
}

/* ----------------------------------------------------------------- rock --- */
function makeRock(variant) {
  const [c, ctx] = canvas(24, 16);
  const base = variant === 1 ? '#7a7d78' : '#8b8d84';
  px(ctx, 'rgba(0,0,0,0.18)', 3, 13, 17, 2);
  px(ctx, '#5b5e58', 3, 6, 17, 8);
  px(ctx, base, 4, 5, 14, 7);
  px(ctx, '#a5a79b', 6, 4, 9, 3);
  px(ctx, '#6e716a', 5, 10, 12, 2);
  return c;
}

/* --------------------------------------------------------------- swings --- */
function makeSwings() {
  const [c, ctx] = canvas(46, 34);
  px(ctx, 'rgba(0,0,0,0.18)', 4, 29, 38, 4);
  px(ctx, '#5f6670', 5, 4, 3, 25);
  px(ctx, '#5f6670', 38, 4, 3, 25);
  px(ctx, '#8f98a3', 5, 3, 36, 3);
  px(ctx, '#3a3f46', 12, 6, 1, 17);
  px(ctx, '#3a3f46', 18, 6, 1, 17);
  px(ctx, '#3a3f46', 27, 6, 1, 17);
  px(ctx, '#3a3f46', 33, 6, 1, 17);
  px(ctx, '#d9a32e', 9, 22, 13, 3);
  px(ctx, '#d9a32e', 24, 22, 13, 3);
  return c;
}

/* ---------------------------------------------------------------- slide --- */
function makeSlide() {
  const [c, ctx] = canvas(28, 38);
  px(ctx, 'rgba(0,0,0,0.18)', 4, 33, 21, 4);
  px(ctx, '#6b7280', 4, 6, 3, 28);
  px(ctx, '#6b7280', 21, 6, 3, 28);
  px(ctx, '#9aa3ad', 4, 5, 20, 2);
  px(ctx, '#3f8ab5', 7, 8, 14, 4);
  px(ctx, '#61b0d6', 8, 12, 12, 3);
  px(ctx, '#e0b34c', 10, 15, 8, 3);
  px(ctx, '#e8654f', 12, 18, 4, 3);
  px(ctx, '#3f4a56', 9, 24, 2, 8);
  px(ctx, '#3f4a56', 17, 24, 2, 8);
  return c;
}

/* -------------------------------------------------------------- sandbox --- */
function makeSandbox() {
  const [c, ctx] = canvas(48, 32);
  px(ctx, 'rgba(0,0,0,0.18)', 4, 27, 40, 4);
  px(ctx, '#6b4a2f', 3, 4, 42, 23);
  px(ctx, '#c7ae77', 6, 7, 36, 17);
  px(ctx, '#d9c08a', 8, 9, 32, 2);
  px(ctx, '#a58a56', 6, 22, 36, 2);
  // bucket and spade
  px(ctx, '#e8654f', 12, 14, 5, 5);
  px(ctx, '#d9a32e', 28, 12, 2, 8);
  px(ctx, '#d9a32e', 26, 11, 6, 2);
  return c;
}

/* ----------------------------------------------- procedural fallbacks --- */
/**
 * Recolour warm autumn foliage to a shaded green. Only the upper canopy is
 * touched so the trunk keeps its bark colours.
 */
function greenifyTree(image, variant) {
  const [out, ctx] = canvas(image.width, image.height);
  ctx.drawImage(image, 0, 0);
  let data;
  try {
    data = ctx.getImageData(0, 0, image.width, image.height);
  } catch {
    return image; // tainted canvas — keep the original art
  }
  const pixels = data.data;
  const canopyHeight = Math.floor(image.height * 0.84);
  const tint = 0.92 + ((variant * 37) % 17) / 100;
  for (let y = 0; y < canopyHeight; y++) {
    for (let x = 0; x < image.width; x++) {
      const i = (y * image.width + x) * 4;
      const a = pixels[i + 3];
      if (a < 48) continue;
      const r = pixels[i];
      const g = pixels[i + 1];
      const b = pixels[i + 2];
      const lum = r * 0.3 + g * 0.59 + b * 0.11;
      if (lum < 26) continue; // keep dark outlines
      const warm = r > b * 1.15 && r > g * 0.92;
      if (!warm) continue;
      pixels[i] = Math.min(255, Math.round(lum * 0.44 + 8));
      pixels[i + 1] = Math.min(255, Math.round(lum * 1.06 * tint + 22));
      pixels[i + 2] = Math.min(255, Math.round(lum * 0.32 + 8));
    }
  }
  ctx.putImageData(data, 0, 0);
  return out;
}

function makeFallbackTree() {
  const [c, ctx] = canvas(64, 72);
  px(ctx, 'rgba(0,0,0,0.2)', 16, 66, 32, 5);
  px(ctx, '#5b3b24', 29, 40, 6, 28);
  pixelDisc(ctx, 32, 28, 20, '#2f5230');
  pixelDisc(ctx, 26, 23, 12, '#3f6b3a');
  pixelDisc(ctx, 39, 26, 11, '#4d7f44');
  px(ctx, '#6a9b57', 28, 17, 8, 3);
  return c;
}

function makeFallbackPalm() {
  const [c, ctx] = canvas(64, 96);
  px(ctx, 'rgba(0,0,0,0.2)', 22, 90, 22, 5);
  for (let i = 0; i < 24; i++) {
    px(ctx, i % 3 === 0 ? '#8a5a31' : '#5a3a22', 30 + Math.round(Math.sin(i / 24 * 2) * 2), 88 - i * 2, 4, 2);
  }
  const leaves = [
    [-26, -18], [-18, -30], [0, -34], [18, -30], [26, -18], [20, -6], [-20, -6], [-26, -2],
  ];
  for (const [dx, dy] of leaves) {
    ctx.strokeStyle = '#2f7a3c';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(31, 40);
    ctx.lineTo(31 + dx, 40 + dy);
    ctx.stroke();
    px(ctx, '#5fa050', 31 + dx - 1, 40 + dy, 2, 2);
  }
  pixelDisc(ctx, 31, 40, 3, '#3f6b3a');
  return c;
}

function makeFallbackCar(body, variant) {
  const [c, ctx] = canvas(32, 52);
  const dark = '#161720';
  px(ctx, dark, 2, 12, 5, 9);
  px(ctx, dark, 25, 12, 5, 9);
  px(ctx, dark, 2, 37, 5, 9);
  px(ctx, dark, 25, 37, 5, 9);
  px(ctx, dark, 6, 6, 20, 41);
  px(ctx, body, 7, 7, 18, 39);
  px(ctx, '#2d5c66', 8, 19, 16, 5);
  px(ctx, '#4b8b96', 9, 20, 14, 1);
  px(ctx, '#1c2a30', 11, 27, 10, 6);
  px(ctx, '#2d5c66', 8, 36, 16, 4);
  px(ctx, '#ffe9ae', 8, 7, 4, 2);
  px(ctx, '#ffe9ae', 20, 7, 4, 2);
  px(ctx, '#ff5a4a', 8, 44, 4, 2);
  px(ctx, '#ff5a4a', 20, 44, 4, 2);
  return c;
}

function makeTruckFallback() {
  const [c, ctx] = canvas(40, 76);
  px(ctx, '#15161d', 1, 12, 6, 10);
  px(ctx, '#15161d', 33, 12, 6, 10);
  px(ctx, '#15161d', 1, 56, 6, 10);
  px(ctx, '#15161d', 33, 56, 6, 10);
  px(ctx, '#20242b', 4, 4, 32, 44);
  px(ctx, '#d7d9d2', 5, 5, 30, 42);
  px(ctx, '#a4a79f', 19, 7, 1, 38);
  px(ctx, '#2f6fb2', 7, 50, 26, 16);
  px(ctx, '#203f4a', 9, 51, 20, 5);
  return c;
}

function makeBoatFallback() {
  const [c, ctx] = canvas(52, 22);
  px(ctx, '#20313a', 3, 5, 46, 12);
  px(ctx, '#e6e8df', 4, 6, 44, 10);
  px(ctx, '#2a8f83', 8, 11, 36, 2);
  px(ctx, '#b4b8ae', 14, 7, 24, 1);
  px(ctx, '#3c4049', 2, 8, 4, 7);
  return c;
}
