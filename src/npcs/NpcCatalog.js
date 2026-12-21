/**
 * NpcCatalog — identities for the pedestrian population (World Completion
 * Phase 6). Pure data + small deterministic helpers; the behaviour engine
 * lives in traffic/PedestrianManager.js, rendering in renderer.js.
 *
 * Appearance sprites: ASSETS/sprites/characters/npc_00..35.png, sliced by
 * tools/slice-character-sheets.py from the supplied NPC animation sheets.
 * Roles are identified from total_npc.jpg / the column sheets (see below).
 */

export const NPC_APPEARANCE_COUNT = 36;

// Identified from total_npc.jpg (9 cols x 4 rows of front portraits):
// column N of that grid = column_N_animation.jpg, rows top-to-bottom =
// top-left, top-right, bottom-left, bottom-right quadrants = npc_N*4+0..3.
// Indices 4/10 carry the main-NPC roles (Maya the paramedic sheet is
// npc_04, Sofia the tourist sheet is npc_10 — renamed sheets, see
// assetManifest MAIN_CHARACTER_SHEETS); 0/2 hold the swapped ambient roles.
export const NPC_ROLES = [
  'doctor', 'street vendor', 'beachgoer', 'skater',        // column_1 (0/2 swapped with Maya/Sofia mains)
  'paramedic', 'mechanic', 'beachgoer', 'elderly resident',    // column_2 (4 = Maya, main NPC)
  'firefighter', 'businesswoman', 'tourist', 'elderly resident', // column_3 (10 = Sofia, main NPC)
  'soldier', 'police officer', 'tourist', 'punk',           // column_4
  'soldier', 'construction worker', 'jogger', 'delivery rider', // column_5
  'hoodie youth', 'businessman', 'police officer', 'security guard', // column_6
  'hiker', 'hoodie youth', 'beachgoer', 'resident',         // column_7
  'resident', 'resident', 'resident', 'construction worker', // column_8
  'commuter', 'resident', 'resident', 'resident',           // column_9
];

export const NPC_FIRST_NAMES = [
  'Maya', 'Arjun', 'Sofia', 'Ravi', 'Elena', 'Tomás', 'Priya', 'Kenji',
  'Aisha', 'Marco', 'Ingrid', 'Yusuf', 'Lena', 'Diego', 'Nadia', 'Omar',
  'Freya', 'Carlos', 'Mei', 'Jonas', 'Fatima', 'Hugo', 'Ananya', 'Felix',
  'Rosa', 'Ivan', 'Tara', 'Noel', 'Bianca', 'Samir', 'Greta', 'Luis',
  'Hana', 'Victor', 'Leila', 'Oskar',
];

/**
 * Personality traits, each 0..1:
 *  friendliness — willingness to stop and chat near the player
 *  caution      — how early/fast they sidestep vehicles
 *  boldness     — willingness to cross roads and linger near traffic
 */
export const PERSONALITIES = {
  calm:      { friendliness: 0.55, caution: 0.45, boldness: 0.45 },
  friendly:  { friendliness: 0.9,  caution: 0.4,  boldness: 0.55 },
  nervous:   { friendliness: 0.35, caution: 0.9,  boldness: 0.15 },
  hurried:   { friendliness: 0.3,  caution: 0.6,  boldness: 0.8 },
  curious:   { friendliness: 0.75, caution: 0.35, boldness: 0.7 },
  reserved:  { friendliness: 0.25, caution: 0.65, boldness: 0.35 },
};
export const PERSONALITY_NAMES = Object.keys(PERSONALITIES);

/** Which routine activity a ped follows for a clock hour + zone. */
export function activityFor(hour, zoneKey) {
  const h = ((hour % 24) + 24) % 24;
  if (h < 5) return 'home';
  if (h < 10) return zoneKey === 'entertainment' ? 'leisure' : 'commute';
  if (h < 17) return zoneKey === 'park' || zoneKey === 'beach' ? 'leisure' : 'work';
  if (h < 22) return zoneKey === 'entertainment' || zoneKey === 'beach' ? 'leisure' : 'errand';
  return 'home';
}

/**
 * Pedestrian density multiplier by district + time phase. Mirrors the
 * traffic TIME_PROFILES shape (traffic/TimeOfDayManager.js) so the city
 * empties at night in the same rhythm for both populations.
 */
export const PED_DENSITY = {
  morning:   { downtown: 0.9, residential: 1.15, entertainment: 0.7,  industrial: 0.9, park: 0.8,  beach: 0.7,  default: 1.0 },
  afternoon: { downtown: 1.0, residential: 0.9,  entertainment: 0.9,  industrial: 0.85, park: 1.2, beach: 1.25, default: 1.0 },
  evening:   { downtown: 1.15, residential: 0.7, entertainment: 1.4, industrial: 0.6, park: 0.7, beach: 1.0, default: 1.0 },
  night:     { downtown: 0.55, residential: 0.3, entertainment: 0.9,  industrial: 0.3, park: 0.2, beach: 0.3, default: 0.4 },
};

export function pedDensityFactor(zoneKey, hour) {
  const h = ((hour % 24) + 24) % 24;
  const phase = h >= 5 && h < 10 ? 'morning' : h >= 10 && h < 17 ? 'afternoon' : h >= 17 && h < 22 ? 'evening' : 'night';
  const table = PED_DENSITY[phase];
  return table[zoneKey] ?? table.default;
}

/** Ambient one-liners. Kept short so the speech bubble stays readable. */
export const AMBIENT_LINES = {
  friendly: [
    'Nice day for a drive!', 'Careful near the crossing!',
    'Love this neighbourhood.', 'Traffic is wild today.',
    'Mind the parked cars!', 'Sunset shift, huh?',
  ],
  curious: [
    '...is that car yours?', 'Never seen that model before.',
    'Where are you headed?', 'Cool rims.',
    'You race at weekends?', 'Hear that engine?',
  ],
  calm: [
    'Morning.', 'Mind the wet paint.', 'Pleasant out.',
    'Crossing by the lights is safest.', 'Long day.',
  ],
  nervous: [
    'P-please drive carefully...', 'Too close!',
    'I saw that chase on the news...', 'Watch the sidewalk!',
  ],
  hurried: [
    'No time to chat!', 'Late, late, late...',
    'Excuse me, coming through!', 'Move it, move it!',
  ],
  reserved: [
    '...', 'Hm.', 'Yep.', 'Mm-hm.',
  ],
  // Context lines override personality when the situation fits.
  context: {
    wanted: ['Is that the police?!', 'Run... I mean, bye!', 'Trouble follows that car.'],
    night: ['Creepy out here...', 'Too quiet tonight.', 'Stay safe out there.'],
  },
};

export function pickAmbientLine(personality, context = {}, rng = Math.random) {
  let pool = AMBIENT_LINES[personality] || AMBIENT_LINES.calm;
  if (context.wantedLevel >= 2 && rng() < 0.6) pool = AMBIENT_LINES.context.wanted;
  else if (context.isNight && rng() < 0.4) pool = AMBIENT_LINES.context.night;
  return pool[Math.floor(rng() * pool.length)] || '...';
}

/**
 * Optional external conversation provider (Phase 6.1 seam). Set a function
 * `(personality, context) => string|null` to override ambient lines (e.g.
 * a future AI conversation service). Returning null/undefined or throwing
 * falls back to the local lines — gameplay never depends on the provider.
 */
let _conversationProvider = null;
export function setConversationProvider(fn) {
  _conversationProvider = typeof fn === 'function' ? fn : null;
}
export function getAmbientLine(personality, context = {}) {
  if (_conversationProvider) {
    try {
      const line = _conversationProvider(personality, context);
      if (typeof line === 'string' && line.length > 0) return line;
    } catch {
      /* provider failure must never break NPC behaviour */
    }
  }
  return pickAmbientLine(personality, context);
}

/** Sprite manifest key for an appearance index (see assetManifest.js). */
export const npcSpriteKey = (appearance) =>
  `char_npc_${String(((appearance % NPC_APPEARANCE_COUNT) + NPC_APPEARANCE_COUNT) % NPC_APPEARANCE_COUNT).padStart(2, '0')}`;
