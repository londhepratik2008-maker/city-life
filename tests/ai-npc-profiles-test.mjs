// Phase A1: five named main NPCs - profiles, placement, no recycling,
// proximity trigger. Headless, mirrors phase6-npc-test setup.
globalThis.document = {
  createElement: () => ({ width: 0, height: 0, getContext: () => ({ fillStyle: '', fillRect() {} }) }),
};
const base = new URL('../src/', import.meta.url).href;
const { createWorld } = await import(base + 'world/world.js');
const { TileType } = await import(base + 'world/tileTypes.js');
const { PedestrianManager } = await import(base + 'traffic/PedestrianManager.js');
const { NPC_ROLES, PERSONALITIES } = await import(base + 'npcs/NpcCatalog.js');
const { MAIN_NPCS, getMainNpcProfile, resolveHomeSpot } = await import(base + 'ai/npcProfiles.js');
const { nearestMainNpc } = await import(base + 'ai/npcProximity.js');
const { designateLocations } = await import(base + 'gameplay/locations.js');

let failures = 0;
const check = (name, cond, extra = '') => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${name} ${extra}`); if (!cond) failures++; };

const world = createWorld({});
designateLocations(world);
const ts = world.tileSize;

/* ---- profile data ---- */
{
  check('profiles: exactly the five named NPCs', MAIN_NPCS.length === 5, MAIN_NPCS.map((p) => p.id).join(','));
  const expected = {
    maya: [4, 'paramedic', 'calm'], arjun: [1, 'street vendor', 'friendly'],
    sofia: [10, 'tourist', 'curious'], tomas: [5, 'mechanic', 'reserved'], diego: [22, 'police officer', 'hurried'],
  };
  for (const p of MAIN_NPCS) {
    const [appearance, role, personality] = expected[p.id];
    check(`profile ${p.id}: appearance/role/personality match NpcCatalog`,
      p.appearance === appearance && NPC_ROLES[appearance] === role && p.role === role
      && p.personality === personality && PERSONALITIES[personality] !== undefined
      && p.backstory.split('.').filter(Boolean).length >= 3
      && p.secret.length > 10 && p.homeSpot && p.voice.pitch > 0 && p.voice.rate > 0
      && Array.isArray(p.likes) && Array.isArray(p.dislikes),
      `${p.name} app=${p.appearance} role=${p.role}`);
  }
  // routine blocks tile the full day without gaps
  for (const p of MAIN_NPCS) {
    let t = 0; let ok = true;
    for (const b of p.routine) { if (b.from !== t || b.to <= b.from) ok = false; t = b.to; }
    check(`profile ${p.id}: routine covers 0-24h`, ok && t === 24, `ends=${t}`);
  }
  check('profiles: lookup by id', getMainNpcProfile('diego')?.role === 'police officer' && getMainNpcProfile('nope') === null);
}

/* ---- placement: all five present, walkable, at their anchors ---- */
const pm = new PedestrianManager(world, { max: 48 });
{
  const mains = pm.mainNpcs();
  check('placement: all five mains spawned at boot', mains.length === 5, mains.map((p) => p.npcId).join(','));
  for (const p of mains) {
    const profile = getMainNpcProfile(p.npcId);
    const spot = resolveHomeSpot(world, profile);
    const dTiles = Math.hypot(p.tx - spot.tx, p.ty - spot.ty);
    const onWalkable = [TileType.SIDEWALK, TileType.PLAZA, TileType.PARK_PATH, TileType.SAND, TileType.WOOD]
      .includes(world.tileAt(p.tx, p.ty)) && !world.isSolidAtPixel(p.x, p.y);
    check(`placement: ${p.npcId} (${profile.name}) at home spot, walkable, correct sprite`,
      p.appearance === profile.appearance && p.name === profile.name && p.role === profile.role
      && p.personality === profile.personality && dTiles <= 16 && onWalkable
      && p.memory.homeTile.tx === p.tx && p.memory.homeTile.ty === p.ty,
      `tile=${p.tx},${p.ty} spot=${spot.tx},${spot.ty} d=${dTiles.toFixed(1)}`);
  }
}

/* ---- no off-screen recycling; routine keeps them local ---- */
{
  const farAway = { x: world.spawn.x + 4000, y: world.spawn.y + 3000, speed: 0 };
  for (let i = 0; i < 120; i++) pm.update(1 / 60, farAway, [], { hour: 13, playerSpeed: 0 });
  const mains = pm.mainNpcs();
  check('no recycling: mains survive the player being far away',
    mains.length === 5, mains.map((p) => p.npcId).join(','));
  const allLocal = mains.every((p) => Math.hypot(p.tx - p.memory.homeTile.tx, p.ty - p.memory.homeTile.ty) <= 60);
  check('routine: mains stay near their home area', allLocal);
  // ensureMainNpcs is idempotent
  pm.ensureMainNpcs();
  check('placement: ensureMainNpcs never duplicates', pm.mainNpcs().length === 5);
  // Reserved named sheets: only the five mains may wear them.
  const mainApps = new Set(MAIN_NPCS.map((p) => p.appearance));
  const ambientWearingMain = pm.active.filter((p) => !p.isMainNpc && mainApps.has(p.appearance));
  check('reserved sheets: no ambient ped uses a main appearance', ambientWearingMain.length === 0,
    ambientWearingMain.map((p) => `${p.name}#${p.appearance}`).join(','));
  const ambientNamedMain = pm.active.filter((p) => !p.isMainNpc && MAIN_NPCS.some((m) => m.name === p.name));
  check('reserved sheets: no ambient ped uses a main name', ambientNamedMain.length === 0,
    ambientNamedMain.map((p) => p.name).join(','));
}

/* ---- proximity detector ---- */
{
  const maya = pm.mainNpcs().find((p) => p.npcId === 'maya');
  const near = nearestMainNpc(maya.x + 40, maya.y, pm.active, { onFoot: true, tileSize: ts });
  check('proximity: on foot within 3 tiles detects Maya',
    near?.ped === maya && near.profile.id === 'maya' && near.distTiles <= 3, near ? `d=${near.distTiles.toFixed(2)}t` : 'null');

  const far = nearestMainNpc(maya.x + 4 * 32 + 40, maya.y, pm.active, { onFoot: true, tileSize: ts });
  // other mains could legitimately be near that point; require Maya NOT first beyond 3 tiles:
  check('proximity: beyond 3 tiles Maya does not trigger',
    far === null || far.ped !== maya, far ? `${far.ped.npcId} d=${far.distTiles.toFixed(2)}t` : 'null');

  const fastDrive = nearestMainNpc(maya.x + 40, maya.y, pm.active, { onFoot: false, speed: 400, tileSize: ts });
  check('proximity: fast vehicle drive-by does not trigger', fastDrive === null || fastDrive.ped !== maya, String(fastDrive?.ped?.npcId));

  const slowDrive = nearestMainNpc(maya.x + 40, maya.y, pm.active, { onFoot: false, speed: 60, tileSize: ts });
  check('proximity: slowed vehicle within 3 tiles triggers',
    slowDrive?.ped === maya, slowDrive ? slowDrive.ped.npcId : 'null');
}

console.log(failures ? `\n${failures} FAILURE(S)` : '\nALL AI NPC PROFILE CHECKS PASSED');
process.exit(failures ? 1 : 0);
