export type ReplayClaimResult = "claimed" | "duplicate";

export interface WebhookReplayStore {
  has(scopeKey: string, eventId: string, nowMs?: number): Promise<boolean>;
  claim(
    scopeKey: string,
    eventId: string,
    ttlSeconds: number,
    nowMs?: number,
  ): Promise<ReplayClaimResult>;
  release(scopeKey: string, eventId: string): Promise<void>;
}

export function createInMemoryReplayStore(): WebhookReplayStore {
  const entries = new Map<string, number>();

  function pruneExpired(nowMs: number): void {
    for (const [key, expiresAt] of entries.entries()) {
      if (expiresAt <= nowMs) {
        entries.delete(key);
      }
    }
  }

  return {
    async has(
      scopeKey: string,
      eventId: string,
      nowMs: number = Date.now(),
    ): Promise<boolean> {
      pruneExpired(nowMs);
      const existing = entries.get(`${scopeKey}\0${eventId}`);
      return existing !== undefined && existing > nowMs;
    },

    async claim(
      scopeKey: string,
      eventId: string,
      ttlSeconds: number,
      nowMs: number = Date.now(),
    ): Promise<ReplayClaimResult> {
      pruneExpired(nowMs);
      const compositeKey = `${scopeKey}\0${eventId}`;
      const existing = entries.get(compositeKey);
      if (existing !== undefined && existing > nowMs) {
        return "duplicate";
      }
      entries.set(compositeKey, nowMs + Math.max(1, ttlSeconds) * 1000);
      return "claimed";
    },

    async release(scopeKey: string, eventId: string): Promise<void> {
      entries.delete(`${scopeKey}\0${eventId}`);
    },
  };
}
