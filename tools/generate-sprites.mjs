/**
 * CITY LIFE — sprite generator
 * Generates placeholder pixel-art sprites as real PNG files so they can be
 * replaced later without touching gameplay code.
 *
 * Usage: node tools/generate-sprites.mjs
 */
import zlib from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_SPRITES = path.join(ROOT, 'ASSETS', 'sprites');

/* ------------------------------------------------------------------ PNG --- */
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function writePNG(file, width, height, pixels) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    pixels.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 9 });
  const png = Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, png);
  console.log('wrote', path.relative(ROOT, file));
}

/* ---------------------------------------------------------------- utils --- */
class Sprite {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.data = Buffer.alloc(w * h * 4);
  }
  set(x, y, color) {
    x = Math.round(x);
    y = Math.round(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 4;
    this.data[i] = color[0];
    this.data[i + 1] = color[1];
    this.data[i + 2] = color[2];
    this.data[i + 3] = color.length > 3 ? color[3] : 255;
  }
  get(x, y) {
    const i = (y * this.w + x) * 4;
    return [this.data[i], this.data[i + 1], this.data[i + 2], this.data[i + 3]];
  }
  rect(x, y, w, h, color) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, color);
  }
  hline(x1, x2, y, color) {
    if (x2 < x1) [x1, x2] = [x2, x1];
    for (let x = x1; x <= x2; x++) this.set(x, y, color);
  }
  vline(x, y1, y2, color) {
    if (y2 < y1) [y1, y2] = [y2, y1];
    for (let y = y1; y <= y2; y++) this.set(x, y, color);
  }
  line(x1, y1, x2, y2, color) {
    x1 = Math.round(x1); y1 = Math.round(y1); x2 = Math.round(x2); y2 = Math.round(y2);
    const dx = Math.abs(x2 - x1), sx = x1 < x2 ? 1 : -1;
    const dy = -Math.abs(y2 - y1), sy = y1 < y2 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      this.set(x1, y1, color);
      if (x1 === x2 && y1 === y2) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x1 += sx; }
      if (e2 <= dx) { err += dx; y1 += sy; }
    }
  }
  disc(cx, cy, r, color) {
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) {
      if (x * x + y * y <= r * r + r * 0.55) this.set(cx + x, cy + y, color);
    }
  }
  save(file) {
    writePNG(path.join(OUT_SPRITES, file), this.w, this.h, this.data);
  }
}

const hex = (s) => [
  parseInt(s.slice(1, 3), 16),
  parseInt(s.slice(3, 5), 16),
  parseInt(s.slice(5, 7), 16),
];

/* ------------------------------------------------------------------ car --- */
function makeCar({ body, light, dark, stripe = '#f3e6c4', glass = '#2b5b66', glassLight = '#4b8b96' }) {
  const s = new Sprite(32, 52);
  const B = hex(body), L = hex(light), D = hex(dark);
  const outline = hex('#161720');
  const tire = hex('#15161d');
  const tread = hex('#2e303c');
  const glassDark = hex(glass);
  const glassHi = hex(glassLight);
  const stripeC = hex(stripe);
  const white = hex('#f0f2ec');
  const headlight = hex('#ffe9ae');
  const taillight = hex('#ff5a4a');

  // tyres
  for (const [x, y] of [[2, 12], [25, 12], [2, 37], [25, 37]]) {
    s.rect(x, y, 5, 9, outline);
    s.rect(x + 1, y + 1, 3, 7, tire);
    s.rect(x + 1, y + 3, 3, 1, tread);
    s.rect(x + 1, y + 6, 3, 1, tread);
  }

  // body silhouette + outline via row spans
  const spans = [
    [6, 16, 8], [7, 20, 6], [8, 22, 5],
  ];
  // rows y : width
  const widthAt = (y) => {
    if (y === 6) return 16;
    if (y === 7 || y === 8) return 20;
    if (y >= 9 && y <= 43) return 22;
    if (y === 44) return 20;
    if (y === 45) return 18;
    if (y === 46) return 12;
    return 0;
  };
  for (let y = 6; y <= 46; y++) {
    const w = widthAt(y);
    if (!w) continue;
    const x = 16 - Math.floor(w / 2);
    s.hline(x, x + w - 1, y, outline);
  }
  // inset body fill
  for (let y = 7; y <= 45; y++) {
    const w = widthAt(y);
    if (!w) continue;
    const x = 16 - Math.floor(w / 2);
    s.hline(x + 1, x + w - 2, y, B);
  }
  // subtle shading along right and lower edges
  for (let y = 9; y <= 43; y++) {
    const w = widthAt(y);
    const x = 16 - Math.floor(w / 2);
    s.vline(x + w - 2, y, y, D);
  }
  // left highlight edge
  for (let y = 10; y <= 40; y++) {
    const w = widthAt(y);
    const x = 16 - Math.floor(w / 2);
    if (y < 20) s.set(x + 1, y, L);
  }
  // front hood vents
  s.hline(9, 11, 12, D);
  s.hline(20, 22, 12, D);
  // racing stripes
  for (const sx of [12, 17]) {
    s.rect(sx, 7, 2, 12, stripeC);
    s.rect(sx, 25, 2, 10, stripeC);
    s.rect(sx, 40, 2, 5, stripeC);
  }
  // windshield
  s.rect(8, 19, 16, 1, outline);
  s.rect(7, 20, 18, 4, glassDark);
  s.rect(8, 20, 16, 1, glassHi);
  s.rect(8, 23, 16, 1, hex('#1f454e'));
  // roof
  s.rect(7, 25, 18, 1, outline);
  s.rect(7, 26, 18, 8, B);
  s.rect(8, 26, 16, 1, L);
  // sunroof
  s.rect(11, 27, 10, 6, hex('#1c2a30'));
  s.rect(12, 28, 8, 1, glassHi);
  // rear window
  s.rect(8, 35, 16, 1, outline);
  s.rect(7, 36, 18, 4, glassDark);
  s.rect(8, 36, 16, 1, glassHi);
  s.rect(8, 39, 16, 1, hex('#1f454e'));
  // trunk / spoiler
  s.hline(6, 25, 43, outline);
  s.hline(7, 24, 42, D);
  // headlights
  s.rect(8, 7, 4, 3, headlight);
  s.rect(20, 7, 4, 3, headlight);
  s.rect(9, 7, 2, 1, white);
  s.rect(21, 7, 2, 1, white);
  // front grille
  s.hline(12, 19, 9, hex('#101116'));
  // tail lights
  s.rect(8, 44, 4, 2, taillight);
  s.rect(20, 44, 4, 2, taillight);
  // mirrors
  s.rect(3, 22, 3, 3, outline);
  s.rect(4, 22, 2, 2, B);
  s.rect(26, 22, 3, 3, outline);
  s.rect(26, 22, 2, 2, B);
  // door seams
  s.hline(6, 7, 25, D);
  s.hline(24, 25, 25, D);
  s.hline(6, 7, 35, D);
  s.hline(24, 25, 35, D);
  return s;
}

const cars = [
  ['player_car.png', { body: '#c8402e', light: '#e86a4c', dark: '#8e2a20' }],
  ['car_blue.png', { body: '#2f6fb2', light: '#5b9bd6', dark: '#1f4a7c' }],
  ['car_teal.png', { body: '#2a8f83', light: '#4fc0ae', dark: '#1a625a' }],
  ['car_yellow.png', { body: '#d9a32e', light: '#f2c95e', dark: '#9a6f17' }],
  ['car_white.png', { body: '#cfd3cc', light: '#eef1e9', dark: '#8c9089' }],
  ['car_gray.png', { body: '#5b606b', light: '#838a97', dark: '#3c4049' }],
];
for (const [file, palette] of cars) makeCar(palette).save(file);

/* ----------------------------------------------------------------- palm --- */
function makePalm(seed, tint) {
  const s = new Sprite(64, 96);
  // deterministic pseudo random
  let st = seed >>> 0;
  const rand = () => {
    st = (st * 1664525 + 1013904223) >>> 0;
    return st / 0xffffffff;
  };
  const outline = hex('#18351e');
  const trunkDark = hex('#5a3a22');
  const trunk = hex('#8a5a31');
  const trunkLight = hex('#b9854d');
  const greens = [hex(tint[0]), hex(tint[1]), hex(tint[2])];

  // curved trunk
  const baseX = 32, baseY = 92, crownX = 31 + Math.round((rand() - 0.5) * 4), crownY = 36;
  for (let t = 0; t <= 1; t += 0.02) {
    const x = baseX + (crownX - baseX) * t + Math.sin(t * 3) * 2;
    const y = baseY + (crownY - baseY) * t;
    s.disc(x, y, 2.2, outline);
    s.disc(x, y - 0.4, 1.4, trunk);
    if (Math.round(t * 20) % 3 === 0) s.set(x - 1, y, trunkLight);
    if (Math.round(t * 20) % 4 === 0) s.set(x + 1, y, trunkDark);
  }
  // fronds
  const fronds = 8;
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + rand() * 0.25;
    const len = 19 + rand() * 11;
    let px = crownX, py = crownY;
    for (let r = 2; r < len; r += 1) {
      const bend = Math.sin(r / len * Math.PI) * 5;
      px = crownX + Math.cos(a) * r + Math.cos(a + Math.PI / 2) * bend * 0.35;
      py = crownY + Math.sin(a) * r * 0.72 + Math.sin(a + Math.PI / 2) * bend * 0.5 - r * 0.18;
      const thick = r < 8 ? 2 : 1;
      s.set(px, py, outline);
      s.set(px + 1, py, outline);
      if (thick === 2) s.set(px, py + 1, outline);
      const g = greens[r > len * 0.75 ? 0 : r > len * 0.4 ? 1 : 2];
      s.set(px, py, g);
      if (r % 3 === 0) {
        s.set(px + Math.sin(a) * 1.6, py + Math.cos(a) * 1.6, greens[1]);
        s.set(px - Math.sin(a) * 1.6, py - Math.cos(a) * 1.6, greens[2]);
      }
    }
    // leaf tip
    s.set(px, py, greens[2]);
  }
  // crown core
  s.disc(crownX, crownY, 3, outline);
  s.disc(crownX, crownY, 2, greens[1]);
  s.set(crownX - 1, crownY - 1, greens[2]);
  // coconuts
  for (const [dx, dy] of [[-2, 3], [2, 4], [0, 5]]) {
    s.disc(crownX + dx, crownY + dy, 1, hex('#4a2d18'));
  }
  return s;
}
makePalm(7, ['#1f5a30', '#2f8340', '#63b75a']).save('palm_a.png');
makePalm(23, ['#25602f', '#3a8f47', '#7cc46b']).save('palm_b.png');

/* ----------------------------------------------------------------- truck --- */
function makeTruck() {
  const s = new Sprite(40, 76);
  const outline = hex('#14151c');
  const cab = hex('#2f6fb2'), cabL = hex('#5b9bd6'), cabD = hex('#1f4a7c');
  const box = hex('#d7d9d2'), boxD = hex('#a4a79f'), boxL = hex('#eef0e8');
  const tire = hex('#15161d');
  // trailer box
  s.rect(4, 4, 32, 44, outline);
  s.rect(5, 5, 30, 42, box);
  s.rect(6, 6, 28, 1, boxL);
  s.vline(8, 7, 45, boxD);
  s.vline(19, 7, 45, boxD);
  s.vline(30, 7, 45, boxD);
  s.hline(6, 33, 28, boxD);
  // container stripes
  for (let y = 8; y < 44; y += 4) s.hline(9, 29, y, boxD);
  // cab
  s.rect(6, 49, 28, 4, outline);
  s.rect(7, 50, 26, 16, cab);
  s.rect(8, 50, 24, 1, cabL);
  s.rect(24, 51, 8, 15, cabD);
  // windshield
  s.rect(9, 51, 22, 5, hex('#203f4a'));
  s.rect(10, 51, 20, 1, hex('#4b8b96'));
  // headlights
  s.rect(8, 63, 5, 3, hex('#ffe9ae'));
  s.rect(27, 63, 5, 3, hex('#ffe9ae'));
  // bumper
  s.rect(7, 67, 26, 3, hex('#333640'));
  // wheels
  for (const [x, y] of [[1, 12], [33, 12], [1, 38], [33, 38], [1, 56], [33, 56]]) {
    s.rect(x, y, 6, 10, outline);
    s.rect(x + 1, y + 1, 4, 8, tire);
  }
  return s;
}
makeTruck().save('truck.png');

/* ------------------------------------------------------------------ boat --- */
function makeBoat() {
  const s = new Sprite(52, 22);
  const outline = hex('#20313a');
  const hull = hex('#e6e8df'), hullD = hex('#b4b8ae');
  const stripe = hex('#2a8f83');
  // hull shape
  for (let x = 2; x <= 49; x++) {
    const t = Math.abs(x - 26) / 26;
    const half = Math.max(1, Math.round(8 * (1 - t * t * 0.85)));
    for (let y = 11 - half; y <= 11 + half; y++) s.set(x, y, outline);
    for (let y = 12 - half; y <= 11 + half - 1; y++) s.set(x, y, hull);
  }
  s.hline(7, 45, 12, stripe);
  s.hline(10, 42, 13, hullD);
  // bench seats
  s.hline(14, 38, 6, hullD);
  s.hline(14, 38, 17, hullD);
  // motor
  s.rect(2, 8, 4, 7, outline);
  s.rect(3, 9, 2, 5, hex('#3c4049'));
  return s;
}
makeBoat().save('boat.png');

console.log('done');
