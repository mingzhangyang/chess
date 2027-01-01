export interface SlidingWindowRateLimiterOptions {
  maxRequests: number;
  windowMs: number;
  /** Earlier requests. The limiter goes on in this array, so its owner can store it. */
  timestamps?: number[];
}

export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly timestamps: number[];

  constructor({ maxRequests, windowMs, timestamps = [] }: SlidingWindowRateLimiterOptions) {
    this.maxRequests = Math.max(1, Math.floor(maxRequests));
    this.windowMs = Math.max(1, Math.floor(windowMs));
    this.timestamps = timestamps;
  }

  allow(now = Date.now()): boolean {
    const cutoff = now - this.windowMs;
    while (this.timestamps.length > 0 && this.timestamps[0] <= cutoff) {
      this.timestamps.shift();
    }

    if (this.timestamps.length >= this.maxRequests) {
      return false;
    }

    this.timestamps.push(now);
    return true;
  }
}
