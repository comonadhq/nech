import { createHash } from "node:crypto";
import { Redis } from "@upstash/redis";
import { decideRateWindow, type RateWindow } from "@nech/domain";
import { createEgressFetch } from "./egress";

export interface RateBudget {
  readonly name: string;
  readonly maxRequests: number;
  readonly windowMs: number;
}
export interface RateLimitReservation {
  readonly window: RateWindow;
  readonly release: () => Promise<void>;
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
  reserve?(
    key: string,
    budget: RateBudget,
    nowMs: number,
  ): Promise<RateLimitReservation>;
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
  const release = async (key: string, budget: RateBudget, nowMs: number) => {
    await within(
      redis.eval(decrement, [windowKey(key, budget, nowMs)], []),
      timeoutMs,
    );
  };
  const hit = async (key: string, budget: RateBudget, nowMs: number) => {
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
  };
  return {
    hit,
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
    release,
    async reserve(key, budget, nowMs) {
      const window = await hit(key, budget, nowMs);
      let released = false;
      return {
        window,
        release: async () => {
          if (released || window._tag !== "allowed") return;
          released = true;
          await release(key, budget, nowMs);
        },
      };
    },
  };
}
export function createLocalRateLimiter({
  maxEntries,
}: {
  maxEntries: number;
}): SharedRateLimitPort {
  const buckets = new Map<
    string,
    Map<string, readonly { readonly id: symbol; readonly at: number }[]>
  >();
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
  ): { readonly window: RateWindow; readonly chargeId?: symbol } {
    const hits = bucketFor(budget.name);
    const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
    const cutoff = nowMs - budget.windowMs;
    const recent = (hits.get(id) ?? []).filter((entry) => entry.at > cutoff);
    const ttlMs = (recent[0]?.at ?? nowMs) + budget.windowMs - nowMs;
    const window = decideRateWindow(
      recent.length + reserved + 1,
      ttlMs,
      budget,
    );
    if (charge && window._tag === "allowed") {
      if (!hits.has(id) && hits.size >= capacity) {
        for (const [entryKey, entries] of hits) {
          const latest = entries[entries.length - 1];
          if (latest === undefined || latest.at <= cutoff)
            hits.delete(entryKey);
        }
        if (hits.size >= capacity) {
          const oldest = hits.keys().next().value;
          if (oldest !== undefined) hits.delete(oldest);
        }
      }
      const chargeId = Symbol();
      recent.push({ id: chargeId, at: nowMs });
      hits.set(id, recent);
      return { window, chargeId };
    }
    return { window };
  }
  const releaseById = (
    key: string,
    budget: RateBudget,
    nowMs: number,
    chargeId?: symbol,
  ) => {
    const hits = buckets.get(budget.name);
    if (hits === undefined) return;
    const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
    const recent = (hits.get(id) ?? []).filter(
      (entry) => entry.at > nowMs - budget.windowMs,
    );
    if (chargeId !== undefined) {
      const index = recent.findIndex((entry) => entry.id === chargeId);
      if (index !== -1) recent.splice(index, 1);
    } else {
      const exactIndex = recent.findLastIndex((entry) => entry.at === nowMs);
      if (exactIndex !== -1) recent.splice(exactIndex, 1);
      else if (recent.length > 0) recent.pop();
    }
    if (recent.length === 0) hits.delete(id);
    else hits.set(id, recent);
  };
  return {
    hit: async (key, budget, nowMs) =>
      decide(key, budget, nowMs, 0, true).window,
    peek: async (key, budget, nowMs, reserved) =>
      decide(key, budget, nowMs, reserved, false).window,
    release: async (key, budget, nowMs) => releaseById(key, budget, nowMs),
    reserve: async (key, budget, nowMs) => {
      const { window, chargeId } = decide(key, budget, nowMs, 0, true);
      let released = false;
      return {
        window,
        release: async () => {
          if (released || window._tag !== "allowed") return;
          released = true;
          releaseById(key, budget, nowMs, chargeId);
        },
      };
    },
  };
}

export function createFallbackRateLimiter(
  primary: SharedRateLimitPort | undefined,
  local: SharedRateLimitPort,
  onFallback: (reason: string) => void,
): SharedRateLimitPort {
  const localCharges = new Map<string, number>();
  const chargeKey = (key: string, budget: RateBudget) =>
    budget.name +
    ":" +
    createHash("sha256").update(key).digest("hex").slice(0, 32);
  const recordLocalCharge = (key: string, budget: RateBudget) => {
    const id = chargeKey(key, budget);
    if (!localCharges.has(id) && localCharges.size >= 4096) {
      const oldest = localCharges.keys().next().value;
      if (oldest !== undefined) localCharges.delete(oldest);
    }
    localCharges.set(id, (localCharges.get(id) ?? 0) + 1);
  };
  const takeLocalCharge = (key: string, budget: RateBudget): boolean => {
    const id = chargeKey(key, budget);
    const count = localCharges.get(id) ?? 0;
    if (count <= 0) return false;
    if (count === 1) localCharges.delete(id);
    else localCharges.set(id, count - 1);
    return true;
  };
  const reportFallback = (error: unknown) => {
    onFallback(
      error instanceof Error && error.message === "timeout"
        ? "timeout"
        : "unavailable",
    );
  };
  return {
    hit: async (key, budget, nowMs) => {
      if (primary) {
        try {
          return await within(primary.hit(key, budget, nowMs), 250);
        } catch (error) {
          reportFallback(error);
        }
      }
      const window = await local.hit(key, budget, nowMs);
      if (window._tag === "allowed") recordLocalCharge(key, budget);
      return window;
    },
    peek: async (key, budget, nowMs, reserved) => {
      if (primary) {
        try {
          return await within(primary.peek(key, budget, nowMs, reserved), 250);
        } catch (error) {
          reportFallback(error);
        }
      }
      return local.peek(key, budget, nowMs, reserved);
    },
    release: async (key, budget, nowMs) => {
      if (takeLocalCharge(key, budget)) {
        await local.release?.(key, budget, nowMs);
        return;
      }
      if (primary?.release) {
        try {
          await within(primary.release(key, budget, nowMs), 250);
        } catch (error) {
          reportFallback(error);
        }
        return;
      }
      await local.release?.(key, budget, nowMs);
    },
    reserve: async (key, budget, nowMs) => {
      if (primary) {
        try {
          const reservation = primary.reserve
            ? await within(primary.reserve(key, budget, nowMs), 250)
            : {
                window: await within(primary.hit(key, budget, nowMs), 250),
                release: async () => {
                  await primary.release?.(key, budget, nowMs);
                },
              };
          let released = false;
          return {
            window: reservation.window,
            release: async () => {
              if (released || reservation.window._tag !== "allowed") return;
              released = true;
              try {
                await within(reservation.release(), 250);
              } catch (error) {
                reportFallback(error);
              }
            },
          };
        } catch (error) {
          reportFallback(error);
        }
      }
      const reservation = local.reserve
        ? await local.reserve(key, budget, nowMs)
        : {
            window: await local.hit(key, budget, nowMs),
            release: async () => {
              await local.release?.(key, budget, nowMs);
            },
          };
      let released = false;
      return {
        window: reservation.window,
        release: async () => {
          if (released || reservation.window._tag !== "allowed") return;
          released = true;
          await reservation.release();
        },
      };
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
