// Local consent lease. No external request can extend the lease.
export class ConsentLease {
  #expiresAt;
  #revoked = false;
  #abort = new AbortController();
  #timer;
  constructor(durationMs, now = Date.now) {
    if (!Number.isSafeInteger(durationMs) || durationMs < 1 || durationMs > 30 * 60 * 1000) throw new Error('Invalid lease duration');
    this.now = now;
    this.#expiresAt = now() + durationMs;
    this.#timer = setTimeout(() => this.revoke(), durationMs);
    this.#timer.unref?.();
  }
  get active() {
    if (!this.#revoked && this.now() >= this.#expiresAt) this.revoke();
    return !this.#revoked;
  }
  get signal() { void this.active; return this.#abort.signal; }
  revoke() {
    if (this.#revoked) return;
    this.#revoked = true;
    clearTimeout(this.#timer);
    this.#abort.abort(new Error('Local consent expired or revoked'));
  }
  assertActive() { if (!this.active) throw new Error('Local consent expired or revoked'); }
  status() { return { authorized: this.active, expiresAt: new Date(this.#expiresAt).toISOString(), revoked: this.#revoked }; }
}
