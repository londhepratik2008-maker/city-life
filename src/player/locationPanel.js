/**
 * LocationPanel (Phase 8) — dynamic action panel for functional
 * locations (gas, garage, hospital, restaurant, dealership, safehouse,
 * parking, police station). Game builds the action list; this file only
 * renders buttons and forwards clicks. Shares the shop panel chrome.
 */
export class LocationPanel {
  constructor(hooks = {}) {
    const el = (id) => (typeof document !== 'undefined' ? document.getElementById(id) : null);
    this.root = el('location-panel');
    this.titleEl = el('location-title');
    this.cashEl = el('location-cash');
    this.msgEl = el('location-message');
    this.actionsEl = el('location-actions');
    this.hooks = hooks; // { getCash(), onAction(key, action) -> {ok,message}, onClose() }
    this.openState = false;
    this._actions = new Map();
    if (this.root) {
      el('location-close')?.addEventListener('click', () => this.close());
    }
  }

  get isOpen() { return this.openState; }

  open({ title = '', actions = [], message = '' } = {}) {
    if (!this.root) return;
    this.openState = true;
    this.root.hidden = false;
    if (this.titleEl) this.titleEl.textContent = title;
    this._message(message);
    this._renderActions(actions);
    this.refresh();
  }

  close() {
    this.openState = false;
    if (this.root) this.root.hidden = true;
    this.hooks.onClose?.();
  }

  /** Rebuild buttons in place (after a purchase changed state). */
  setActions(actions) {
    this._renderActions(actions);
    this.refresh();
  }

  refresh() {
    const cash = this.hooks.getCash ? this.hooks.getCash() : 0;
    if (this.cashEl) this.cashEl.textContent = `$${Number(cash).toLocaleString('en-US')}`;
    for (const [key, { action, btn }] of this._actions) {
      const price = action.price || 0;
      btn.disabled = !!action.disabled || cash < price;
    }
  }

  _renderActions(actions) {
    this._actions.clear();
    if (!this.actionsEl || typeof document === 'undefined') return;
    this.actionsEl.textContent = '';
    for (const action of actions) {
      const btn = document.createElement('button');
      btn.className = 'shop-btn';
      btn.textContent = action.price ? `${action.label} — $${action.price}` : action.label;
      btn.addEventListener('click', () => this._click(action.key));
      this.actionsEl.appendChild(btn);
      this._actions.set(action.key, { action, btn });
    }
  }

  _click(key) {
    const entry = this._actions.get(key);
    if (!entry) return;
    const res = this.hooks.onAction ? this.hooks.onAction(key, entry.action) : { ok: false, message: '' };
    this._message(res.message || (res.ok ? 'Done.' : ''));
    if (res.ok) this.hooks.onActionDone?.(key);
    this.refresh();
  }

  _message(text) {
    if (this.msgEl) this.msgEl.textContent = text;
  }
}
