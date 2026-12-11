/**
 * Economy (Phase 4, expanded Phase 12).
 *
 * The SINGLE ledger for all player money: every mission reward,
 * purchase, repair, fine and sale flows through earn()/spend() and is
 * recorded with a reason. Totals (earned/spent) feed achievements and
 * the debug dashboard; the recent ledger is kept for auditing/balance.
 */
let _txSeq = 1;

export class Economy {
  constructor(startingCash = 0) {
    this.cash = Math.max(0, Math.floor(startingCash));
    this.totalEarned = 0;
    this.totalSpent = 0;
    this.transactions = 0;
    this.ledger = []; // [{id,label,amount,balance}] newest last, capped
  }

  /** Balance after a change, recorded in the ledger. */
  _record(label, amount) {
    this.transactions++;
    this.ledger.push({ id: _txSeq++, label: label || 'transaction', amount, balance: this.cash });
    if (this.ledger.length > 200) this.ledger.shift();
  }

  /** Add money. Returns the new balance. */
  earn(amount, reason = 'income') {
    const n = Math.max(0, Math.floor(amount || 0));
    if (!n) return this.cash;
    this.cash += n;
    this.totalEarned += n;
    this._record(reason, n);
    return this.cash;
  }

  /** Spend money if affordable. Returns true on success. */
  spend(amount, reason = 'purchase') {
    const n = Math.max(0, Math.floor(amount || 0));
    if (n > this.cash) return false;
    this.cash -= n;
    this.totalSpent += n;
    if (n > 0) this._record(reason, -n);
    else this.transactions++;
    return true;
  }

  formatted() {
    return `$${this.cash.toLocaleString('en-US')}`;
  }

  serialize() {
    return {
      cash: this.cash,
      totalEarned: this.totalEarned,
      totalSpent: this.totalSpent,
      transactions: this.transactions,
    };
  }

  load(data) {
    if (!data || typeof data !== 'object') return;
    if (Number.isFinite(data.cash)) this.cash = Math.max(0, Math.floor(data.cash));
    if (Number.isFinite(data.totalEarned)) this.totalEarned = Math.max(0, data.totalEarned);
    if (Number.isFinite(data.totalSpent)) this.totalSpent = Math.max(0, data.totalSpent);
    if (Number.isFinite(data.transactions)) this.transactions = Math.max(0, data.transactions);
  }
}
