import { test, expect } from "bun:test";
import {
  createFallbackRateLimiter,
  createLocalRateLimiter,
  createUpstashRateLimiter,
} from "../src/rate-limit";
test("[control:b24-shared-limit] shares atomic counts and peeks without charging", async () => {
  const counts = new Map<string, number>();
  const redis = {
    eval: async (_script: string, keys: string[], args: number[]) => {
      const key = keys[0] ?? "";
      const current = counts.get(key) ?? 0;
      const limit = args[1];
      if (limit !== undefined && current >= limit) {
        return [current + 1, args[0] ?? 1000];
      }
      const next = current + 1;
      counts.set(key, next);
      return [next, args[0] ?? 1000];
    },
    get: async (key: string) => counts.get(key) ?? null,
  };
  const budget = { name: "test", windowMs: 1000, maxRequests: 1 };
  const [one, two] = [
    createUpstashRateLimiter(redis, { timeoutMs: 250 }),
    createUpstashRateLimiter(redis, { timeoutMs: 250 }),
  ] as const;
  expect(await one.peek("abc", budget, 0, 0)).toEqual({ _tag: "allowed" });
  expect(await two.hit("abc", budget, 0)).toEqual({ _tag: "allowed" });
  expect(await one.hit("abc", budget, 0)).toEqual({
    _tag: "limited",
    retryAfterSeconds: 1,
  });
  expect(Array.from(counts.entries())).toEqual([
    ["nech:rl:test:ba7816bf8f01cfea414140de5dae2223:0", 1],
  ]);
  expect(await two.hit("abc", budget, 1000)).toEqual({ _tag: "allowed" });
});
test("falls back on slow and failed requests and evicts the oldest local key", async () => {
  const reasons: string[] = [];
  const local = createLocalRateLimiter({ maxEntries: 1 });
  const fallback = createFallbackRateLimiter(
    {
      hit: () => new Promise(() => {}),
      peek: () => Promise.reject(new Error("secret")),
    },
    local,
    (r) => reasons.push(r),
  );
  const budget = { name: "test", windowMs: 1000, maxRequests: 1 };
  expect(await fallback.hit("a", budget, 0)).toEqual({ _tag: "allowed" });
  expect(await fallback.peek("a", budget, 0, 0)).toEqual({
    _tag: "limited",
    retryAfterSeconds: 1,
  });
  await local.hit("b", budget, 0);
  expect(await local.hit("a", budget, 0)).toEqual({ _tag: "allowed" });
  expect(reasons).toEqual(["timeout", "unavailable"]);
});

test("isolates local rate-limit buckets per route budget so spray on one route cannot evict another", async () => {
  const local = createLocalRateLimiter({ maxEntries: 4 });
  const register = { name: "oauth-register", windowMs: 60000, maxRequests: 1 };
  const webhook = {
    name: "provider-webhook",
    windowMs: 60000,
    maxRequests: 600,
  };
  expect(await local.hit("203.0.113.7", register, 0)).toEqual({
    _tag: "allowed",
  });
  expect(await local.hit("203.0.113.7", register, 0)).toEqual({
    _tag: "limited",
    retryAfterSeconds: 60,
  });
  for (let i = 0; i < 10; i++)
    await local.hit(`spray-${i}:203.0.113.7`, webhook, 0);
  expect(await local.hit("203.0.113.7", register, 0)).toEqual({
    _tag: "limited",
    retryAfterSeconds: 60,
  });
});

test("fallback limiter releases a local fallback charge even after Redis recovers", async () => {
  let redisUp = false;
  let redisReleases = 0;
  const reasons: string[] = [];
  const local = createLocalRateLimiter({ maxEntries: 16 });
  const primary = {
    hit: async () => {
      if (!redisUp) throw new Error("redis down");
      return { _tag: "allowed" as const };
    },
    peek: async () => {
      if (!redisUp) throw new Error("redis down");
      return { _tag: "allowed" as const };
    },
    release: async () => {
      if (!redisUp) throw new Error("redis down");
      redisReleases += 1;
    },
  };
  const fallback = createFallbackRateLimiter(primary, local, (r) =>
    reasons.push(r),
  );
  const budget = { name: "email-probe", windowMs: 60000, maxRequests: 1 };
  expect(await fallback.hit("adapter-1:198.51.100.1", budget, 1000)).toEqual({
    _tag: "allowed",
  });
  redisUp = true;
  await fallback.release?.("adapter-1:198.51.100.1", budget, 1000);
  expect(redisReleases).toBe(0);
  redisUp = false;
  expect(await fallback.hit("adapter-1:198.51.100.1", budget, 1000)).toEqual({
    _tag: "allowed",
  });
  await fallback.release?.("adapter-1:198.51.100.1", budget, 1000);

  const localRes = await fallback.reserve?.(
    "adapter-2:198.51.100.2",
    budget,
    2000,
  );
  expect(localRes?.window).toEqual({ _tag: "allowed" });
  redisUp = true;
  const primaryRes = await fallback.reserve?.(
    "adapter-2:198.51.100.2",
    budget,
    2000,
  );
  expect(primaryRes?.window).toEqual({ _tag: "allowed" });
  await localRes?.release();
  expect(redisReleases).toBe(0);
  await primaryRes?.release();
  expect(redisReleases).toBe(1);
  redisUp = false;
  expect(
    (await fallback.reserve?.("adapter-2:198.51.100.2", budget, 2000))?.window,
  ).toEqual({ _tag: "allowed" });
});

test("local limiter release removes the exact reserved timestamp rather than the newest charge", async () => {
  const local = createLocalRateLimiter({ maxEntries: 16 });
  const budget = { name: "email-probe", windowMs: 60_000, maxRequests: 2 };
  const first = await local.reserve?.("k", budget, 1_000);
  const second = await local.reserve?.("k", budget, 5_000);
  expect(first?.window).toEqual({ _tag: "allowed" });
  expect(second?.window).toEqual({ _tag: "allowed" });
  await first?.release();
  expect(await local.peek("k", budget, 62_000, 1)).toEqual({
    _tag: "limited",
    retryAfterSeconds: 3,
  });
});
