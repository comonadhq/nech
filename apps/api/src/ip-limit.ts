import type { Context } from "hono";
import {
  createLocalRateLimiter,
  isRecord,
  type SharedRateLimitPort,
} from "@nech/runtime";
export interface ConnectRateLimit {
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly maxEntries?: number | undefined;
}

export function routeLimit(
  shared: SharedRateLimitPort | undefined,
  name: string,
  config: ConnectRateLimit,
) {
  const limiter =
    shared ?? createLocalRateLimiter({ maxEntries: config.maxEntries ?? 4096 });
  const budget = { ...config, name };
  return async (key: string, now: number, reserved?: number) => {
    const decision =
      reserved === undefined
        ? await limiter.hit(key, budget, now)
        : await limiter.peek(key, budget, now, reserved);
    return decision._tag === "limited" ? decision.retryAfterSeconds : 0;
  };
}

export function resolveClientIp(c: Context, trustProxy: boolean) {
  if (trustProxy) {
    const fly = c.req.header("fly-client-ip")?.trim();
    const forwarded = c.req
      .header("x-forwarded-for")
      ?.split(",")
      .map((hop) => hop.trim())
      .filter(Boolean)
      .at(-1);
    if (fly) return fly;
    if (forwarded) return forwarded;
  }
  const env: unknown = c.env;
  return isRecord(env) && typeof env.remoteAddress === "string"
    ? env.remoteAddress.trim() || "unknown"
    : "unknown";
}
