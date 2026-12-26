/**
 * Single-process, in-memory sliding-window rate limiter.
 *
 * Accepted limitation (per project scope): state lives in process memory, so it
 * would NOT coordinate limits across multiple horizontally scaled server
 * instances without a shared store such as Redis.
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: {
    maxRequests: number;
    windowMs: number;
    now?: () => number;
  }) {
    this.maxRequests = options.maxRequests;
    this.windowMs = options.windowMs;
    this.now = options.now ?? (() => Date.now());
  }

  /**
   * Synchronously checks and records a request for `key`.
   * Because check + append happen in one synchronous turn with no `await`,
   * concurrent requests in the same Node process cannot race past `maxRequests`.
   * Rejected calls (returning `false`) are NOT recorded against the window.
   */
  tryAcquire(key: string): boolean {
    const currentTime = this.now();
    const cutoff = currentTime - this.windowMs;
    const existing = this.buckets.get(key) ?? [];
    const active = existing.filter((ts) => ts > cutoff);

    if (active.length >= this.maxRequests) {
      if (active.length === 0) {
        this.buckets.delete(key);
      } else {
        this.buckets.set(key, active);
      }
      return false;
    }

    active.push(currentTime);
    this.buckets.set(key, active);
    return true;
  }

  reset(): void {
    this.buckets.clear();
  }
}
