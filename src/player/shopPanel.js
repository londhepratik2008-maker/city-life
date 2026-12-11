import { buildingName } from './interactions.js';

/**
 * ShopPanel (Phase 7) — minimal DOM shop opened at shop-style buildings.
 * Items act on the economy + current vehicle state via callbacks supplied
 * by Game, so this file knows only DOM. Prices live here.
 */
export const SHOP_ITEMS = Object.freeze({
  repair: { label: 'Repair vehicle', price: 120 },
  nitro: { label: 'Refill nitro', price: 40 },
  tuneup: { label: 'Full tune-up (repair + nitro)', price: 250 },
});

export class ShopPanel {
  constructor(hooks = {}) {
    const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    this.root = el('shop-panel');
    this.titleEl = el('shop-title');
    this.cashEl = el('shop-cash');
    this.msgEl = el('shop-message');
    this.hooks = hooks; // { getCash(), onBuy(itemKey, price) -> {ok, message} }
    this.openState = false;
    this.buttons = {};
    if (this.root) {
      for (const btn of this.root.querySelectorAll('[data-shop-item]')) {
        const key = btn.getAttribute('data-shop-item');
        this.buttons[key] = btn;
        btn.addEventListener('click', () => this.buy(key));
      }
      el('shop-close')?.addEventListener('click', () => this.close());
    }
  }

  get isOpen() { return this.openState; }

  open(building) {
    if (!this.root) return;
    this.openState = true;
    this.root.hidden = false;
    if (this.titleEl) this.titleEl.textContent = buildingName(building || {}).toUpperCase();
    this._message('');
    this.refresh();
  }

  close() {
    this.openState = false;
    if (this.root) this.root.hidden = true;
    this.hooks.onClose?.();
  }

  refresh() {
    const cash = this.hooks.getCash ? this.hooks.getCash() : 0;
    if (this.cashEl) this.cashEl.textContent = `$${Number(cash).toLocaleString('en-US')}`;
    for (const [key, item] of Object.entries(SHOP_ITEMS)) {
      const btn = this.buttons[key];
      if (!btn) continue;
      btn.disabled = cash < item.price;
      btn.textContent = `${item.label} — $${item.price}`;
    }
  }

  buy(key) {
    const item = SHOP_ITEMS[key];
    if (!item) return;
    const res = this.hooks.onBuy ? this.hooks.onBuy(key, item.price) : { ok: false, message: '' };
    this._message(res.message || (res.ok ? 'Done.' : 'Not enough cash.'));
    this.refresh();
    if (res.ok) this.hooks.onBought?.(key);
  }

  _message(text) {
    if (this.msgEl) this.msgEl.textContent = text;
  }
}
