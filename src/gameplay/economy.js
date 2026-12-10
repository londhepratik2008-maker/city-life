/**
 * Player cash (Phase 4). Deliberately tiny and self-contained so future
 * systems (shops, fines, vehicle purchases) can build on it.
 */
export class Economy {
  constructor(startingCash = 0) {
    this.cash = Math.max(0, Math.floor(startingCash));
    this.totalEarned = 0;
    this.transactions = 0;
  }

  /** Add money. Returns the new balance. */
  earn(amount, _reason = null) {
    const n = Math.max(0, Math.floor(amount || 0));
    this.cash += n;
    this.totalEarned += n;
    this.transactions += 1;
    return this.cash;
  }

  /** Spend money if affordable. Returns true on success. */
  spend(amount) {
    const n = Math.max(0, Math.floor(amount || 0));
    if (n > this.cash) return false;
    this.cash -= n;
    this.transactions += 1;
    return true;
  }

  formatted() {
    return `$${this.cash.toLocaleString('en-US')}`;
  }
}
