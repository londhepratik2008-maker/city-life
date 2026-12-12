// Master World Expansion Part 2 — absolute asset-availability policy:
// reserved plots record, available-structure styles, processed-asset files,
// and the audit registry's coverage of every reserved plot.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const base = new URL('../src/', import.meta.url).href;

const { RESERVED_PLOTS, GROUND_TREATMENTS, AVAILABLE_STRUCTURE_STYLES, ASSET_POLICY } =
  await import(base + 'world/reservations.js');
const { BUILDING_PALETTES } = await import(base + 'world/buildingStyles.js');
const { ASSET_MANIFEST } = await import(base + 'assets/assetManifest.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

/* ---- policy flags ---- */
check('policy: never invent buildings, empty land intentional, audit first',
  ASSET_POLICY.neverInventBuildings === true
  && ASSET_POLICY.emptyLandIntentional === true
  && ASSET_POLICY.auditBeforePlacement === true
  && ASSET_POLICY.preserveOriginalAssets === true);

/* ---- reserved plots: complete records, natural ground only ---- */
{
  const ids = RESERVED_PLOTS.map((p) => p.id);
  const unique = new Set(ids).size === ids.length;
  const complete = RESERVED_PLOTS.every((p) =>
    typeof p.intendedUse === 'string' && p.intendedUse.length > 0
    && typeof p.missingAsset === 'string' && p.missingAsset.length > 10
    && GROUND_TREATMENTS.includes(p.groundTreatment)
    && p.status === 'reserved-empty');
  check('reservations: 7 unique plots, each records use + missing asset +natural ground',
    unique && RESERVED_PLOTS.length === 7 && complete,
    `ids=${ids.join(',')}`);
  const uses = RESERVED_PLOTS.map((p) => p.intendedUse.toLowerCase()).join(' | ');
  check('reservations: airport/university/hotel/mall/bus terminal/station/subway covered',
    ['airport', 'university', 'hotel', 'mall', 'bus terminal', 'station building', 'subway']
      .every((k) => uses.includes(k)));
}

/* ---- available styles: every claimed style really has palettes ---- */
{
  const ok = AVAILABLE_STRUCTURE_STYLES.every((s) => Array.isArray(BUILDING_PALETTES[s]) && BUILDING_PALETTES[s].length > 0);
  const warehouseAndCinema = AVAILABLE_STRUCTURE_STYLES.includes('warehouse')
    && BUILDING_PALETTES.venue.some((p) => p.name === 'cinema');
  check('available structures: all claimed styles exist in buildingStyles (warehouse + cinema-venue incl.)',
    ok && warehouseAndCinema, `styles=${AVAILABLE_STRUCTURE_STYLES.join(',')}`);
  const claimedMissing = ['airport', 'university', 'hotel', 'mall'];
  check('available structures: no invented styles claimed',
    !AVAILABLE_STRUCTURE_STYLES.some((s) => claimedMissing.includes(s)));
}

/* ---- processed derivative files + manifest wiring ---- */
{
  const files = [
    'ASSETS/sprites/vehicles/bus_blue.png',
    'ASSETS/sprites/trains/train_cars.png',
    'ASSETS/sprites/collectibles/coin_sheet.png',
    'ASSETS/sprites/props/bus_shelter.png',
  ];
  check('derivatives: sliced/keyed transit assets exist on disk',
    files.every((f) => fs.existsSync(root + f)), files.join(', '));
  check('manifest: derivatives reachable for standalone embedding',
    ASSET_MANIFEST.sprites.veh_bus_blue && ASSET_MANIFEST.sprites.coinSheet
    && ASSET_MANIFEST.sprites.trainCars && ASSET_MANIFEST.sprites.busShelter);
  const refs = [
    'ASSETS/vehicles/taxi.png', 'ASSETS/infrastructure/trains.png',
    'ASSETS/buildings/buildings-infrastructure-reference.jpg',
  ];
  check('originals preserved: reference panels untouched',
    refs.every((f) => fs.existsSync(root + f)));
}

/* ---- registry doc covers policy + every reservation ---- */
{
  const doc = fs.readFileSync(root + 'docs/ASSET-REGISTRY.md', 'utf8');
  const coversAll = RESERVED_PLOTS.every((p) => doc.includes(p.id));
  check('registry doc: policy + all 7 reservations + audit sections present',
    coversAll && doc.includes('never invent') && doc.includes('TEX-32') && doc.includes('BLD-house')
    && doc.includes('TRN-CARS') && doc.includes('no audio files'),
    `docBytes=${doc.length}`);
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL PART 2 ASSET-POLICY CHECKS PASSED');
process.exit(failures ? 1 : 0);
