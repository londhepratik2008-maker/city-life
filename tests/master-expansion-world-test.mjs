// Master World Expansion Parts 3–4: expanded coordinate space anchored on
// the preserved core city, sparse chunk store (core-only materialization),
// and the district/sector registry integrity.
globalThis.document = {
  createElement: (t) => (t === 'canvas'
    ? { width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {}, drawImage() {}, createRadialGradient: () => ({ addColorStop() {} }), save() {}, restore() {}, translate() {}, rotate() {}, scale() {}, beginPath() {}, arc() {}, fill() {}, stroke() {}, moveTo() {}, lineTo() {}, closePath() {}, strokeRect() {} }) }
    : {}),
};
const base = new URL('../src/', import.meta.url).href;

const { createWorld } = await import(base + 'world/world.js');
const {
  TILE_PX, TARGET_TILES, CHUNK_TILES, CORE_OFFSET, CORE_TILES,
  sourceToTile, tileToSource, coreToExpanded, expandedToCore, isCoreExpandedTile,
  chunkCoordForTile, chunkRangeForTileRect, coreExpandedRect,
} = await import(base + 'world/worldSpace.js');
const { SECTORS, sectorAtTile, sectorById, sectorsForReservation } = await import(base + 'world/districtRegistry.js');
const { ChunkStore } = await import(base + 'world/chunkStore.js');
const { RESERVED_PLOTS } = await import(base + 'world/reservations.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

/* ---- coordinate conversions + anchor ---- */
{
  const a = coreToExpanded(0, 0);
  const b = coreToExpanded(319, 223);
  const back = expandedToCore(b.x, b.y);
  check('space: core anchored at (1688,1720), round-trip exact, scale constants retained',
    TILE_PX === 32 && TARGET_TILES === 16384 && sourceToTile(211) === 1688 && tileToSource(8) === 1
    && a.x === 1688 && a.y === 1720 && b.x === 2007 && b.y === 1943
    && back.x === 319 && back.y === 223
    && isCoreExpandedTile(1688, 1720) && isCoreExpandedTile(2007, 1943) && !isCoreExpandedTile(2008, 1720));
  const cc = chunkCoordForTile(2007, 1943);
  const range = chunkRangeForTileRect(1688, 1720, 1688 + 320, 1720 + 224);
  check('space: chunk math (64px chunks, core spans 6×5 chunk coords)',
    CHUNK_TILES === 64 && cc.cx === 31 && cc.cy === 30
    && range.cx1 - range.cx0 === 5 && range.cy1 - range.cy0 === 4,
    `range=${JSON.stringify(range)}`);
}

/* ---- chunk store: sparse core materialization, verbatim tiles ---- */
{
  const world = createWorld({});
  const store = new ChunkStore().materializeCoreCity(world);
  let mismatch = 0;
  for (let ly = 0; ly < world.height; ly++) {
    for (let lx = 0; lx < world.width; lx++) {
      const e = coreToExpanded(lx, ly);
      if (store.tileAtExpanded(e.x, e.y) !== world.tileAt(lx, ly)) mismatch++;
    }
  }
  const far = store.tileAtExpanded(6000, 2000); // airport sector: ungenerated
  check('chunk store: only core chunks materialized (30), tiles verbatim, sectors sparse-null',
    store.generatedCount === 30 && mismatch === 0 && far === null && !store.isGenerated(6000, 2000),
    `chunks=${store.generatedCount} mismatches=${mismatch}`);
  const bldgs = store.allBuildings();
  check('chunk store: every live building registered exactly once across chunks',
    bldgs.length === world.buildings.length && bldgs.length === 623,
    `unique=${bldgs.length} live=${world.buildings.length}`);
  void CORE_TILES;
}

/* ---- sector registry ---- */
{
  const ids = SECTORS.map((s) => s.id);
  const inCanvas = SECTORS.every((s) =>
    s.tiles.x0 >= 0 && s.tiles.y0 >= 0 && s.tiles.x1 <= TARGET_TILES && s.tiles.y1 <= TARGET_TILES
    && s.tiles.x1 > s.tiles.x0 && s.tiles.y1 > s.tiles.y0);
  const core = sectorById('SEC-CORE');
  const rect = coreExpandedRect();
  const coreOk = core && core.tiles.x0 === rect.x0 && core.tiles.y0 === rect.y0
    && core.tiles.x1 - core.tiles.x0 === 320 && core.tiles.y1 - core.tiles.y0 === 224
    && core.provisionalSource.x0 === 211 && core.provisionalSource.y0 === 215;
  check('sectors: 11 unique sectors inside the 16384 canvas; core = actual anchored city',
    new Set(ids).size === 11 && inCanvas && coreOk, `ids=${ids.join(',')}`);
  const centres = SECTORS.every((s) => {
    const cx = Math.floor((s.tiles.x0 + s.tiles.x1) / 2);
    const cy = Math.floor((s.tiles.y0 + s.tiles.y1) / 2);
    return sectorAtTile(cx, cy) === s;
  });
  check('sectors: sectorAtTile resolves every sector centre to itself', centres);
  // No sector overlaps the preserved core city rect (except the core itself).
  const overlapsCore = SECTORS.filter((s) => s.id !== 'SEC-CORE').some((s) =>
    s.tiles.x0 < rect.x1 && s.tiles.x1 > rect.x0 && s.tiles.y0 < rect.y1 && s.tiles.y1 > rect.y0);
  check('sectors: no other sector intrudes on the preserved core city', !overlapsCore);
  // Reservation links are real Part-2 reservations.
  const resIds = new Set(RESERVED_PLOTS.map((p) => p.id));
  const linksOk = SECTORS.every((s) => s.reservations.every((r) => resIds.has(r)))
    && sectorsForReservation('RES-01')[0].id === 'SEC-AIRPORT'
    && sectorsForReservation('RES-06')[0].id === 'SEC-TRANSPORT';
  check('sectors: RES links valid (airport→RES-01, transport→RES-05/06/07)', linksOk);
  // Provisional conversion spot-checks (source ×8).
  const airport = sectorById('SEC-AIRPORT');
  check('sectors: provisional source coords preserved and converted ×8',
    airport.provisionalSource.x0 === 620 && airport.tiles.x0 === 4960 && airport.tiles.y0 === 1760);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PART 3–4 WORLD-SPACE CHECKS PASSED');
process.exit(failures ? 1 : 0);
