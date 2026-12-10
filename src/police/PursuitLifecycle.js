/**
 * PursuitLifecycle — lifecycle states for response vehicles (Phase 4):
 *   REQUESTED -> SPAWNING -> ACTIVE <-> PURSUING -> DISENGAGING ->
 *   RETURNING -> RECYCLED
 * Protected states (ACTIVE/PURSUING/DISENGAGING/RETURNING) are exempt
 * from civilian cleanup via the shared VehiclePopulationManager.
 */
export const RESPONSE_LIFECYCLE = {
  REQUESTED: 'requested',
  SPAWNING: 'spawning',
  ACTIVE: 'active',
  PURSUING: 'pursuing',
  DISENGAGING: 'disengaging',
  RETURNING: 'returning',
  RECYCLED: 'recycled',
};

export const LIFECYCLE_TRANSITIONS = {
  [RESPONSE_LIFECYCLE.REQUESTED]: [RESPONSE_LIFECYCLE.SPAWNING, RESPONSE_LIFECYCLE.RECYCLED],
  [RESPONSE_LIFECYCLE.SPAWNING]: [RESPONSE_LIFECYCLE.ACTIVE, RESPONSE_LIFECYCLE.RECYCLED],
  [RESPONSE_LIFECYCLE.ACTIVE]: [RESPONSE_LIFECYCLE.PURSUING, RESPONSE_LIFECYCLE.DISENGAGING, RESPONSE_LIFECYCLE.RECYCLED],
  [RESPONSE_LIFECYCLE.PURSUING]: [RESPONSE_LIFECYCLE.ACTIVE, RESPONSE_LIFECYCLE.DISENGAGING, RESPONSE_LIFECYCLE.RECYCLED],
  [RESPONSE_LIFECYCLE.DISENGAGING]: [RESPONSE_LIFECYCLE.RETURNING, RESPONSE_LIFECYCLE.ACTIVE, RESPONSE_LIFECYCLE.RECYCLED],
  [RESPONSE_LIFECYCLE.RETURNING]: [RESPONSE_LIFECYCLE.RECYCLED, RESPONSE_LIFECYCLE.ACTIVE],
  [RESPONSE_LIFECYCLE.RECYCLED]: [],
};

export function canTransition(from, to) {
  if (!from || from === to) return true;
  const allowed = LIFECYCLE_TRANSITIONS[from];
  return !!allowed && allowed.includes(to);
}

/** Map a PoliceManager AI state onto the response lifecycle. */
export function lifecycleForPoliceState(state) {
  switch (state) {
    case 'pursuit':
    case 'search':
      return RESPONSE_LIFECYCLE.PURSUING;
    case 'disengagement':
      return RESPONSE_LIFECYCLE.DISENGAGING;
    default: // patrol, detection
      return RESPONSE_LIFECYCLE.ACTIVE;
  }
}

export function isEngagedState(state) {
  return state === RESPONSE_LIFECYCLE.PURSUING || state === RESPONSE_LIFECYCLE.ACTIVE;
}
