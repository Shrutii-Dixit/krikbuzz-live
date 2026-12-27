export const RATE_LIMIT_WINDOW_MS = 10_000;
export const RATE_LIMIT_MAX = 5;

// In-memory sliding window per user. Enough for a single server process.
const attempts = new Map<number, number[]>();

export function checkRateLimit(userId: number, now = Date.now()): boolean {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const recent = (attempts.get(userId) ?? []).filter((time) => time > cutoff);
  if (recent.length >= RATE_LIMIT_MAX) {
    attempts.set(userId, recent);
    return false;
  }
  recent.push(now);
  attempts.set(userId, recent);
  return true;
}

// Tests use this so one test's messages do not affect the next.
export function resetRateLimits(): void {
  attempts.clear();
}
