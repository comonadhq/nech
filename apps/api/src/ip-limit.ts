import type { Context } from "hono";
import { isRecord } from "@nech/runtime";
export interface ConnectRateLimit {
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly maxEntries?: number;
}

export function createBoundedSlidingWindowLimiter({
  maxRequests,
  windowMs,
  maxEntries = 4096,
}: ConnectRateLimit) {
  const hits = new Map<string, number[]>();
  return (ip: string, now: number, record = true, reserved = 0) => {
    const recent = (hits.get(ip) ?? []).filter((time) => time > now - windowMs);
    if (recent.length + reserved >= maxRequests) {
      return Math.max(
        1,
        Math.ceil(((recent[0] ?? now) + windowMs - now) / 1000),
      );
    }
    if (!record) return 0;
    hits.delete(ip);
    if (hits.size >= maxEntries) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    recent.push(now);
    hits.set(ip, recent);
    return 0;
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
