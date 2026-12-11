/**
 * PlayerProgression + Achievements (Phase 12).
 *
 * XP comes from missions (by tier), purchases, repairs, collectibles
 * and district first-visits. Level curve: level L requires
 * 100 * (L-1)^2 cumulative XP (L2=100, L3=400, L5=1600, L10=8100).
 * Achievements are evaluated against a plain stats snapshot whenever
 * Game reports an event; each unlocks once, pays a small XP bonus and
 * is persisted in the safehouse save.
 */

export const ACHIEVEMENTS = Object.freeze([
  { id: 'first_mission', title: 'First Paycheck', desc: 'Complete any mission', xp: 25, test: (s) => s.missionsCompleted >= 1 },
  { id: 'ten_missions', title: 'Regular', desc: 'Complete 10 missions', xp: 75, test: (s) => s.missionsCompleted >= 10 },
  { id: 'story_complete', title: 'City Legend', desc: 'Finish the story', xp: 200, test: (s) => s.storyDone },
  { id: 'first_car', title: 'New Wheels', desc: 'Buy your first vehicle', xp: 50, test: (s) => s.purchases >= 1 },
  { id: 'collector3', title: 'Collector', desc: 'Own 3 vehicles', xp: 100, test: (s) => s.vehiclesOwned >= 3 },
  { id: 'rich5000', title: 'High Roller', desc: 'Earn $5,000 lifetime', xp: 100, test: (s) => s.lifetimeEarned >= 5000 },
  { id: 'wrench', title: 'Wrench Hand', desc: 'Repair a vehicle 3 times', xp: 50, test: (s) => s.repairs >= 3 },
  { id: 'explorer', title: 'Explorer', desc: 'Visit every district', xp: 100, test: (s) => s.districtsVisited >= 8 },
  { id: 'treasure10', title: 'Treasure Hunter', desc: 'Find 10 stashes', xp: 75, test: (s) => s.collectibles >= 10 },
  { id: 'clean_record', title: 'Clean Slate', desc: 'Turn yourself in and clear fines', xp: 40, test: (s) => s.finesPaid >= 1 },
]);

const TITLES = ['Newcomer', 'Errand Runner', 'Wheelman', 'Street Regular', 'City Driver', 'Pro', 'Ace', 'Kingpin', 'Legend', 'Icon'];

export function levelForXp(xp) {
  return Math.floor(Math.sqrt(Math.max(0, xp) / 100)) + 1;
}
export function xpForLevel(level) {
  return 100 * Math.max(0, level - 1) * Math.max(0, level - 1);
}

export class PlayerProgression {
  constructor() {
    this.xp = 0;
    this.achievements = new Set();
    this.districtsVisited = new Set();
    this.counters = { repairs: 0, purchases: 0, finesPaid: 0, collectibles: 0, missionsCompleted: 0 };
  }

  get level() { return levelForXp(this.xp); }
  get title() { return TITLES[Math.min(TITLES.length - 1, this.level - 1)] || 'Newcomer'; }
  /** 0..1 progress within the current level. */
  get levelProgress() {
    const lo = xpForLevel(this.level);
    const hi = xpForLevel(this.level + 1);
    return hi > lo ? Math.max(0, Math.min(1, (this.xp - lo) / (hi - lo))) : 1;
  }

  addXp(amount) {
    const before = this.level;
    this.xp += Math.max(0, Math.floor(amount || 0));
    return { leveledUp: this.level > before, level: this.level };
  }

  /** Record a district's first visit; returns true if it was new. */
  visitDistrict(key) {
    if (!key || key === 'edge' || this.districtsVisited.has(key)) return false;
    this.districtsVisited.add(key);
    return true;
  }

  /**
   * Evaluate achievements against a stats snapshot. Returns newly
   * unlocked achievement objects (XP bonuses already applied).
   */
  evaluateAchievements(snapshot) {
    const unlocked = [];
    for (const a of ACHIEVEMENTS) {
      if (this.achievements.has(a.id)) continue;
      let ok = false;
      try { ok = !!a.test(snapshot); } catch { ok = false; }
      if (ok) {
        this.achievements.add(a.id);
        unlocked.push(a);
        this.addXp(a.xp);
      }
    }
    return unlocked;
  }

  snapshot({ missionsCompleted = 0, storyDone = false, vehiclesOwned = 0, lifetimeEarned = 0 } = {}) {
    return {
      missionsCompleted,
      storyDone,
      vehiclesOwned,
      lifetimeEarned,
      repairs: this.counters.repairs,
      purchases: this.counters.purchases,
      finesPaid: this.counters.finesPaid,
      collectibles: this.counters.collectibles,
      districtsVisited: this.districtsVisited.size,
    };
  }

  serialize() {
    return {
      xp: this.xp,
      achievements: [...this.achievements],
      districtsVisited: [...this.districtsVisited],
      counters: { ...this.counters },
    };
  }

  load(data) {
    if (!data || typeof data !== 'object') return;
    if (Number.isFinite(data.xp)) this.xp = Math.max(0, Math.floor(data.xp));
    if (Array.isArray(data.achievements)) this.achievements = new Set(data.achievements);
    if (Array.isArray(data.districtsVisited)) this.districtsVisited = new Set(data.districtsVisited);
    if (data.counters && typeof data.counters === 'object') {
      for (const k of Object.keys(this.counters)) {
        if (Number.isFinite(data.counters[k])) this.counters[k] = Math.max(0, Math.floor(data.counters[k]));
      }
    }
  }
}
