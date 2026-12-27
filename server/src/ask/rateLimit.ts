export const ASK_RATE_LIMIT_WINDOW_MS = 10_000;
export const ASK_RATE_LIMIT_MAX = 5;

// Simple per-user sliding window for Ask requests, enough for one server process.
const attempts = new Map<number, number[]>();

export function checkAskRateLimit(userId: number, now = Date.now()): boolean {
  const cutoff = now - ASK_RATE_LIMIT_WINDOW_MS;
  const recent = (attempts.get(userId) ?? []).filter((time) => time > cutoff);
  if (recent.length >= ASK_RATE_LIMIT_MAX) {
    attempts.set(userId, recent);
    return false;
  }
  recent.push(now);
  attempts.set(userId, recent);
  return true;
}

export function resetAskRateLimits(): void {
  attempts.clear();
}
