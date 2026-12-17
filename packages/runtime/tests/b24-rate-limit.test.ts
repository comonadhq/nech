import { test, expect } from "bun:test";
import {
  createFallbackRateLimiter,
  createLocalRateLimiter,
  createUpstashRateLimiter,
} from "../src/rate-limit";
test("[control:b24-shared-limit] shares atomic counts and peeks without charging", async () => {
  const counts = new Map<string, number>();
  const redis = {
    eval: async (_script: string, keys: string[]) => {
      const key = keys[0] ?? "";
      const count = (counts.get(key) ?? 0) + 1;
      counts.set(key, count);
      return [count, 1000];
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
    ["nech:rl:test:ba7816bf8f01cfea414140de5dae2223:0", 2],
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
