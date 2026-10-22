interface Entry {
  failures: number[];
  lockedUntil: number;
}

/**
 * In-memory brute-force guard: after `maxFailures` wrong keys inside
 * `windowMs`, the IP is locked out for `lockoutMs`. Memory is bounded by
 * pruning stale entries and capping the table size.
 */
export class FailureTracker {
  private readonly entries = new Map<string, Entry>();
  private readonly maxEntries = 10_000;
  private readonly maxFailures: number;
  private readonly windowMs: number;
  private readonly lockoutMs: number;
  private readonly now: () => number;

  constructor(maxFailures: number, windowMs: number, lockoutMs: number, now: () => number = Date.now) {
    this.maxFailures = maxFailures;
    this.windowMs = windowMs;
    this.lockoutMs = lockoutMs;
    this.now = now;
  }

  /** Milliseconds left in the lockout, or 0 when the IP may try. */
  lockedFor(ip: string): number {
    const entry = this.entries.get(ip);
    if (!entry) return 0;
    return Math.max(0, entry.lockedUntil - this.now());
  }

  recordFailure(ip: string): void {
    const now = this.now();
    let entry = this.entries.get(ip);
    if (!entry) {
      if (this.entries.size >= this.maxEntries) this.prune(now);
      entry = { failures: [], lockedUntil: 0 };
      this.entries.set(ip, entry);
    }
    entry.failures = entry.failures.filter((t) => now - t < this.windowMs);
    entry.failures.push(now);
    if (entry.failures.length >= this.maxFailures) {
      entry.lockedUntil = now + this.lockoutMs;
      entry.failures = [];
    }
  }

  recordSuccess(ip: string): void {
    this.entries.delete(ip);
  }

  private prune(now: number): void {
    for (const [ip, entry] of this.entries) {
      const recent = entry.failures.some((t) => now - t < this.windowMs);
      if (!recent && entry.lockedUntil <= now) this.entries.delete(ip);
    }
    // Still full (e.g. under a distributed attack): drop the oldest entries.
    while (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
