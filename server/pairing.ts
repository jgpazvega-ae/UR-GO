import * as crypto from 'crypto';

/**
 * One-time pairing code: the person at the box's screen starts pairing (shows a 6-digit code), the URCap on the pendant sends it
 * and receives the access token. Replaces typing a long token on the teach pendant.
 * Safeguards: random code, 10 min lifetime, single use, 5 wrong attempts invalidate it, 30 s global cool-down, constant-time compare.
 */
export type RedeemResult = { ok: true; token: string } | { ok: false; error: string; retryAfterMs?: number };

export class Pairing {
  private code: string | null = null; private expires = 0; private fails = 0; private lockedUntil = 0;
  constructor(private tokenOf: () => string, private now: () => number = Date.now) {}

  start(ttlMs = 600_000): { code: string; expiresAt: number } {
    this.code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0'); this.expires = this.now() + ttlMs; this.fails = 0;
    return { code: this.code, expiresAt: this.expires };
  }
  active(): boolean { return this.code !== null && this.now() < this.expires; }
  cancel(): void { this.code = null; }

  redeem(given: unknown): RedeemResult {
    const t = this.now();
    if (t < this.lockedUntil) return { ok: false, error: 'too many attempts; wait and start pairing again', retryAfterMs: this.lockedUntil - t };
    if (!this.code || t >= this.expires) { this.code = null; return { ok: false, error: 'no active pairing code; start pairing on the UR GO box' }; }
    const g = Buffer.from(typeof given === 'string' ? given.trim() : ''); const c = Buffer.from(this.code);
    if (g.length === c.length && crypto.timingSafeEqual(g, c)) { this.code = null; return { ok: true, token: this.tokenOf() }; }
    if (++this.fails >= 5) { this.code = null; this.lockedUntil = t + 30_000; return { ok: false, error: 'wrong code too many times; pairing code cancelled', retryAfterMs: 30_000 }; }
    return { ok: false, error: `wrong code (${5 - this.fails} attempts left)` };
  }
}
