import { MISSION_TEMPLATES, makeHelpers, MissionCategory } from './missionTemplates.js';
import { TileType } from '../world/tileTypes.js';

/**
 * DynamicMissionGenerator (Phase 9) — picks and builds missions from
 * structured templates under gameplay constraints:
 *  - progression tier (from total completions) gates harder templates
 *  - vehicle-required templates only when the player is driving
 *  - anti-repetition: recent template ids excluded, per-category cooldown,
 *    final points kept away from recent mission endpoints
 *  - validation: every reach point must be in-bounds and non-solid
 *    (road or landmark), rewards/time limits clamped to sane ranges
 *  - optional external provider: an injected sync function may propose a
 *    mission ("future API-powered generation"). It is validated like any
 *    template output, and ANY failure (throw, invalid, absent) silently
 *    falls back to local templates — core gameplay never depends on it.
 */

export const GENERATOR_LIMITS = Object.freeze({
  maxReward: 5000,
  minTimeLimit: 5,
  maxTimeLimit: 900,
  recentTemplateWindow: 4,
  categoryCooldownSec: 15,
  recentPointMinDist: 300,
  buildRetries: 8,
});

export function validateMissionDraft(draft, world) {
  if (!draft || !Array.isArray(draft.objectives)) return { ok: false, reason: 'no-objectives' };
  const ts = world.tileSize;
  for (const o of draft.objectives) {
    if (!o || typeof o.kind !== 'string') return { ok: false, reason: 'bad-objective' };
    if (o.kind === 'reach') {
      if (!Number.isFinite(o.x) || !Number.isFinite(o.y)) return { ok: false, reason: 'bad-point' };
      if (o.x < 0 || o.y < 0 || o.x >= world.width * ts || o.y >= world.height * ts) return { ok: false, reason: 'out-of-bounds' };
      if (world.isSolidAtPixel(o.x, o.y)) return { ok: false, reason: 'solid-point' };
      const t = world.tileAt(Math.floor(o.x / ts), Math.floor(o.y / ts));
      if (t !== TileType.ROAD && world.isSolidTile(Math.floor(o.x / ts), Math.floor(o.y / ts))) {
        return { ok: false, reason: 'unreachable-point' };
      }
    }
  }
  const reward = draft.reward || 0;
  if (!Number.isFinite(reward) || reward < 0 || reward > GENERATOR_LIMITS.maxReward) return { ok: false, reason: 'bad-reward' };
  if (draft.timeLimit != null && (!Number.isFinite(draft.timeLimit) || draft.timeLimit < GENERATOR_LIMITS.minTimeLimit || draft.timeLimit > GENERATOR_LIMITS.maxTimeLimit)) {
    return { ok: false, reason: 'bad-timer' };
  }
  return { ok: true };
}

export class DynamicMissionGenerator {
  constructor(world, { rng = Math.random, provider = null } = {}) {
    this.world = world;
    this.rng = rng;
    this.provider = provider; // optional sync hook (ctx) -> draft|null; never required
    this.helpers = makeHelpers(world, rng);
    this.history = []; // template ids, oldest..newest
    this.recentPoints = []; // final objective points
    this.lastCategoryAt = new Map();
    this.stats = { generated: 0, providerUsed: 0, providerRejected: 0, fallbackRetries: 0 };
  }

  _recentTemplateIds() {
    return new Set(this.history.slice(-GENERATOR_LIMITS.recentTemplateWindow));
  }

  _eligible(ctx) {
    const recent = this._recentTemplateIds();
    const tier = ctx.progressionTier || 0;
    return MISSION_TEMPLATES.filter((t) => {
      if ((t.minTier || 0) > tier) return false;
      if (t.vehicleRequired && !ctx.driving) return false;
      if (recent.has(t.id)) return false;
      const last = this.lastCategoryAt.get(t.category);
      if (last != null && ctx.simTime != null && ctx.simTime - last < GENERATOR_LIMITS.categoryCooldownSec) return false;
      return true;
    });
  }

  _weight(t, ctx) {
    let w = 1;
    const done = (ctx.completedByCategory && ctx.completedByCategory[t.category]) || 0;
    if (!done) w += 1.5; // favour untried categories (variety)
    if (t.category === MissionCategory.DISTRICT && ctx.districtKey && ctx.districtKey !== 'edge') w += 0.5;
    return w;
  }

  _pickWeighted(list, ctx) {
    let total = 0;
    for (const t of list) total += this._weight(t, ctx);
    let roll = this.rng() * total;
    for (const t of list) {
      roll -= this._weight(t, ctx);
      if (roll <= 0) return t;
    }
    return list[list.length - 1];
  }

  _finalPoint(draft) {
    for (let i = draft.objectives.length - 1; i >= 0; i--) {
      const o = draft.objectives[i];
      if (o && o.kind === 'reach') return { x: o.x, y: o.y };
    }
    return null;
  }

  _tooCloseToRecent(point) {
    if (!point) return false;
    return this.recentPoints.slice(-5).some((p) => Math.hypot(p.x - point.x, p.y - point.y) < GENERATOR_LIMITS.recentPointMinDist);
  }

  /** Try the optional external provider; validated, never trusted blindly. */
  _tryProvider(ctx) {
    if (!this.provider) return null;
    let draft = null;
    try {
      draft = this.provider({ ...ctx, world: this.world });
    } catch {
      this.stats.providerRejected++;
      return null; // API down/throwing -> local fallback, gameplay unaffected
    }
    if (!draft) return null;
    const v = validateMissionDraft(draft, this.world);
    if (!v.ok) { this.stats.providerRejected++; return null; }
    this.stats.providerUsed++;
    return draft;
  }

  /**
   * Generate one mission. ctx: {player:{x,y}, driving, districtKey, hour,
   * wantedLevel, progressionTier, completedByCategory, ownedCount, simTime}
   * opts: { forceCategory } (random events). Returns a mission draft with
   * templateId/category filled in, or null if nothing validates.
   */
  generate(ctx, { forceCategory = null } = {}) {
    const fullCtx = { ...ctx, world: this.world };
    const providerDraft = this._tryProvider(fullCtx);
    if (providerDraft && !forceCategory) {
      return this._finish(providerDraft, { templateId: providerDraft.templateId || 'api', category: providerDraft.category || MissionCategory.EVENT }, ctx);
    }

    let pool = this._eligible(fullCtx);
    if (forceCategory) pool = pool.filter((t) => t.category === forceCategory);
    if (!pool.length) return null;

    for (let attempt = 0; attempt < GENERATOR_LIMITS.buildRetries; attempt++) {
      const template = this._pickWeighted(pool, fullCtx);
      let draft = null;
      try {
        draft = template.build(fullCtx, this.helpers, this.rng);
      } catch {
        draft = null;
      }
      if (!draft) { this.stats.fallbackRetries++; continue; }
      const v = validateMissionDraft(draft, this.world);
      if (!v.ok) { this.stats.fallbackRetries++; continue; }
      if (this._tooCloseToRecent(this._finalPoint(draft))) { this.stats.fallbackRetries++; continue; }
      return this._finish(draft, template, ctx);
    }
    return null;
  }

  _finish(draft, templateLike, ctx) {
    const tier = ctx.progressionTier || 0;
    const rewardScale = templateLike.delegate === 'legacyDelivery' ? 1 : 1 + tier * 0.2;
    const mission = {
      templateId: templateLike.id || templateLike.templateId || 'unknown',
      category: templateLike.category || MissionCategory.EVENT,
      title: templateLike.title || draft.title || 'Mission',
      delegate: templateLike.delegate || draft.delegate || null,
      objectives: draft.objectives || [],
      reward: Math.round((draft.reward || 0) * rewardScale / 5) * 5,
      timeLimit: draft.timeLimit ?? null,
      districtKey: draft.districtKey || null,
      par: !!draft.par,
      difficulty: Math.min(5, 1 + tier + (templateLike.minTier || 0)),
    };
    if (mission.delegate !== 'legacyDelivery' && mission.objectives.length === 0 && !mission.delegate) return null;
    this.history.push(mission.templateId);
    if (ctx.simTime != null) this.lastCategoryAt.set(mission.category, ctx.simTime);
    const fp = this._finalPoint(mission);
    if (fp) {
      this.recentPoints.push(fp);
      if (this.recentPoints.length > 12) this.recentPoints.shift();
    }
    this.stats.generated++;
    return mission;
  }
}
