import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { decideRateWindow, type RateWindow } from "@nech/domain";
import { createEgressFetch } from "./egress";

export interface RateBudget {
  readonly name: string;
  readonly maxRequests: number;
  readonly windowMs: number;
}
export interface SharedRateLimitPort {
  hit(key: string, budget: RateBudget, nowMs: number): Promise<RateWindow>;
  peek(
    key: string,
    budget: RateBudget,
    nowMs: number,
    reserved: number,
  ): Promise<RateWindow>;
  release?(key: string, budget: RateBudget, nowMs: number): Promise<void>;
}
function windowKey(key: string, budget: RateBudget, nowMs: number) {
  const digest = createHash("sha256").update(key).digest("hex").slice(0, 32);
  return [
    "nech",
    "rl",
    budget.name,
    digest,
    Math.floor(nowMs / budget.windowMs),
  ].join(":");
}
const increment =
  "local c = tonumber(redis.call('GET', KEYS[1]) or '0') if c >= tonumber(ARGV[2]) then local t = redis.call('PTTL', KEYS[1]) return {c + 1, t >= 0 and t or tonumber(ARGV[1])} end c = redis.call('INCR', KEYS[1]) if c == 1 then redis.call('PEXPIRE', KEYS[1], ARGV[1]) end return {c, redis.call('PTTL', KEYS[1])}";
const decrement =
  "local c = tonumber(redis.call('GET', KEYS[1]) or '0') if c > 0 then return redis.call('DECR', KEYS[1]) end return 0";
async function within<T>(operation: Promise<T>, timeoutMs: number) {
  const deadline = Promise.withResolvers<never>();
  const timer = setTimeout(
    () => deadline.reject(new Error("timeout")),
    timeoutMs,
  );
  try {
    return await Promise.race([operation, deadline.promise]);
  } finally {
    clearTimeout(timer);
  }
}
interface RedisCounters {
  eval(script: string, keys: string[], args: number[]): Promise<unknown>;
  get(key: string): Promise<unknown>;
}
export function createUpstashRateLimiter(
  redis: RedisCounters,
  { timeoutMs }: { timeoutMs: number },
): SharedRateLimitPort {
  return {
    async hit(key, budget, nowMs) {
      const ttl = budget.windowMs - (nowMs % budget.windowMs);
      const result = await within(
        redis.eval(
          increment,
          [windowKey(key, budget, nowMs)],
          [ttl, budget.maxRequests],
        ),
        timeoutMs,
      );
      if (!Array.isArray(result) || result.length !== 2)
        throw new Error("invalid counter response");
      const [count, remaining]: unknown[] = result;
      if (
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count < 1 ||
        typeof remaining !== "number" ||
        !Number.isSafeInteger(remaining) ||
        remaining < 0
      )
        throw new Error("invalid counter response");
      return decideRateWindow(count, remaining, budget);
    },
    async peek(key, budget, nowMs, reserved) {
      const count =
        (await within(redis.get(windowKey(key, budget, nowMs)), timeoutMs)) ??
        0;
      if (
        typeof count !== "number" ||
        !Number.isSafeInteger(count) ||
        count < 0
      )
        throw new Error("invalid counter response");
      return decideRateWindow(
        count + reserved + 1,
        budget.windowMs - (nowMs % budget.windowMs),
        budget,
      );
    },
    async release(key, budget, nowMs) {
      await within(
        redis.eval(decrement, [windowKey(key, budget, nowMs)], []),
        timeoutMs,
      );
    },
  };
}
export function createLocalRateLimiter({
  maxEntries,
}: {
  maxEntries: number;
}): SharedRateLimitPort {
  const buckets = new Map<string, Map<string, readonly number[]>>();
  const capacity = Math.min(4096, Math.max(1, Math.floor(maxEntries) || 1));
  function bucketFor(name: string) {
    let hits = buckets.get(name);
    if (hits === undefined) {
      if (buckets.size >= 64) {
        const oldest = buckets.keys().next().value;
        if (oldest !== undefined) buckets.delete(oldest);
      }
      hits = new Map();
      buckets.set(name, hits);
    }
    return hits;
  }
  function decide(
    key: string,
    budget: RateBudget,
    nowMs: number,
    reserved: number,
    charge: boolean,
  ) {
    const hits = bucketFor(budget.name);
    const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
    const cutoff = nowMs - budget.windowMs;
    const recent = (hits.get(id) ?? []).filter((time) => time > cutoff);
    const ttlMs = (recent[0] ?? nowMs) + budget.windowMs - nowMs;
    const decision = decideRateWindow(
      recent.length + reserved + 1,
      ttlMs,
      budget,
    );
    if (charge && decision._tag === "allowed") {
      if (!hits.has(id) && hits.size >= capacity) {
        for (const [entryKey, times] of hits) {
          const latest = times[times.length - 1];
          if (latest === undefined || latest <= cutoff) hits.delete(entryKey);
        }
        if (hits.size >= capacity) {
          const oldest = hits.keys().next().value;
          if (oldest !== undefined) hits.delete(oldest);
        }
      }
      recent.push(nowMs);
      hits.set(id, recent);
    }
    return decision;
  }
  return {
    hit: async (key, budget, nowMs) => decide(key, budget, nowMs, 0, true),
    peek: async (key, budget, nowMs, reserved) =>
      decide(key, budget, nowMs, reserved, false),
    release: async (key, budget, nowMs) => {
      const hits = buckets.get(budget.name);
      if (hits === undefined) return;
      const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
      const recent = (hits.get(id) ?? []).filter(
        (time) => time > nowMs - budget.windowMs,
      );
      if (recent.length > 0) recent.pop();
      if (recent.length === 0) hits.delete(id);
      else hits.set(id, recent);
    },
  };
}

export function createFallbackRateLimiter(
  primary: SharedRateLimitPort | undefined,
  local: SharedRateLimitPort,
  onFallback: (reason: string) => void,
): SharedRateLimitPort {
  async function decide(
    run: (port: SharedRateLimitPort) => Promise<RateWindow>,
  ) {
    if (primary) {
      try {
        return await within(run(primary), 250);
      } catch (error) {
        onFallback(
          error instanceof Error && error.message === "timeout"
            ? "timeout"
            : "unavailable",
        );
      }
    }
    return run(local);
  }
  return {
    hit: (...args) => decide((port) => port.hit(...args)),
    peek: (...args) => decide((port) => port.peek(...args)),
    release: async (...args) => {
      if (primary?.release) {
        try {
          await within(primary.release(...args), 250);
          return;
        } catch (error) {
          onFallback(
            error instanceof Error && error.message === "timeout"
              ? "timeout"
              : "unavailable",
          );
        }
      }
      await local.release?.(...args);
    },
  };
}
export function createConfiguredRateLimiter(
  env: Readonly<Record<string, string | undefined>>,
  onFallback: (reason: string) => void,
): SharedRateLimitPort {
  const url = env.UPSTASH_REDIS_REST_URL;
  const token = env.UPSTASH_REDIS_REST_TOKEN;
  const local = createLocalRateLimiter({ maxEntries: 4096 });
  if (!url || !token)
    return createFallbackRateLimiter(undefined, local, onFallback);
  const send = createEgressFetch([
    {
      origin: new URL(url).origin,
      methods: ["POST"],
      maxRequestBytes: 16_384,
      maxResponseBytes: 65_536,
      socketTimeoutMs: 250,
      totalTimeoutMs: 250,
    },
  ]);
  const redis = new Redis({
    request: async (req) => {
      const response = await send(url, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify(req.body),
      });
      if (!response.ok) throw new Error("counter unavailable");
      return response.json();
    },
  });
  return createFallbackRateLimiter(
    createUpstashRateLimiter(redis, { timeoutMs: 250 }),
    local,
    onFallback,
  );
}
