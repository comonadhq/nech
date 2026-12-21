import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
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
  const check = async (key: string, now: number, reserved?: number) => {
    const decision =
      reserved === undefined
        ? await limiter.hit(key, budget, now)
        : await limiter.peek(key, budget, now, reserved);
    return decision._tag === "limited" ? decision.retryAfterSeconds : 0;
  };
  return Object.assign(check, {
    release: async (key: string, now: number) => {
      await limiter.release?.(key, budget, now);
    },
    reserve: async (key: string, now: number) => {
      if (limiter.reserve) {
        const reservation = await limiter.reserve(key, budget, now);
        return {
          retryAfterSeconds:
            reservation.window._tag === "limited"
              ? reservation.window.retryAfterSeconds
              : 0,
          release: reservation.release,
        };
      }
      const decision = await limiter.hit(key, budget, now);
      let released = false;
      return {
        retryAfterSeconds:
          decision._tag === "limited" ? decision.retryAfterSeconds : 0,
        release: async () => {
          if (released || decision._tag !== "allowed") return;
          released = true;
          await limiter.release?.(key, budget, now);
        },
      };
    },
  });
}

function parseIpv6Groups(address: string): number[] | undefined {
  const lower = address.toLowerCase();
  const [head, tail] = lower.split("::");
  if (lower.split("::").length > 2 || head === undefined) return undefined;
  const expand = (part: string) => {
    if (part === "") return [];
    const tokens = part.split(":");
    const out: number[] = [];
    for (const token of tokens) {
      if (token.includes(".")) {
        const octets = token.split(".").map((n) => Number(n));
        if (octets.length !== 4 || octets.some((n) => n < 0 || n > 255))
          return undefined;
        out.push(
          ((octets[0] ?? 0) << 8) | (octets[1] ?? 0),
          ((octets[2] ?? 0) << 8) | (octets[3] ?? 0),
        );
      } else {
        const value = Number.parseInt(token, 16);
        if (!Number.isInteger(value) || value < 0 || value > 0xffff)
          return undefined;
        out.push(value);
      }
    }
    return out;
  };
  const left = expand(head);
  const right = tail === undefined ? [] : expand(tail);
  if (left === undefined || right === undefined) return undefined;
  const missing = 8 - left.length - right.length;
  if (tail === undefined ? missing !== 0 : missing < 0) return undefined;
  return [...left, ...Array<number>(missing).fill(0), ...right];
}

export function normalizeClientIp(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "unknown";
  const unbracketed =
    trimmed.startsWith("[") && trimmed.endsWith("]")
      ? trimmed.slice(1, -1)
      : trimmed;
  const zoneIndex = unbracketed.indexOf("%");
  const candidate =
    zoneIndex === -1 ? unbracketed : unbracketed.slice(0, zoneIndex);
  const family = isIP(candidate);
  if (family === 4) return candidate;
  if (family === 6) {
    const groups = parseIpv6Groups(candidate);
    if (groups !== undefined) {
      if (
        groups[0] === 0 &&
        groups[1] === 0 &&
        groups[2] === 0 &&
        groups[3] === 0 &&
        groups[4] === 0 &&
        groups[5] === 0xffff
      ) {
        const hi = groups[6] ?? 0;
        const lo = groups[7] ?? 0;
        return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
      }
      return (
        groups
          .slice(0, 4)
          .map((g) => g.toString(16))
          .join(":") + "::/64"
      );
    }
  }
  return trimmed;
}

export const INTERNAL_CLIENT_IP_HEADER = "x-nech-client-ip";
export const INTERNAL_CLIENT_IP_SIG_HEADER = "x-nech-client-ip-sig";
const MIN_INTERNAL_CLIENT_IP_SECRET_LENGTH = 32;
const CLIENT_IP_SIG_MAX_SKEW_SECONDS = 60;
const CLIENT_IP_SIG_PATTERN = /^v1\.(\d{1,12})\.([A-Za-z0-9_-]{43})$/;

export function verifyClientIpAttestation(
  headers: Headers,
  secret: string | undefined,
  nowMs: number,
): string | undefined {
  const trimmedSecret = secret?.trim() ?? "";
  if (trimmedSecret.length < MIN_INTERNAL_CLIENT_IP_SECRET_LENGTH) {
    return undefined;
  }
  const rawIp = headers.get(INTERNAL_CLIENT_IP_HEADER);
  const rawSig = headers.get(INTERNAL_CLIENT_IP_SIG_HEADER);
  if (rawIp === null || rawSig === null) {
    return undefined;
  }
  if (rawIp !== rawIp.trim() || isIP(rawIp) === 0) {
    return undefined;
  }
  const match = CLIENT_IP_SIG_PATTERN.exec(rawSig);
  if (match === null) {
    return undefined;
  }
  const tsSec = Number.parseInt(match[1] ?? "", 10);
  const providedMac = match[2] ?? "";
  const nowSec = Math.floor(nowMs / 1000);
  if (
    !Number.isSafeInteger(tsSec) ||
    Math.abs(nowSec - tsSec) > CLIENT_IP_SIG_MAX_SKEW_SECONDS
  ) {
    return undefined;
  }
  const expectedMac = createHmac("sha256", trimmedSecret)
    .update(`nech-client-ip:v1:${tsSec}:${rawIp}`, "utf8")
    .digest("base64url");
  const providedBuf = Buffer.from(providedMac, "utf8");
  const expectedBuf = Buffer.from(expectedMac, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return undefined;
  }
  return normalizeClientIp(rawIp);
}

export function resolveTrustedClientIp(
  c: Context,
  options: {
    readonly trustProxy: boolean;
    readonly internalClientIpSecret?: string | undefined;
    readonly nowMs: number;
  },
): string {
  return (
    verifyClientIpAttestation(
      c.req.raw.headers,
      options.internalClientIpSecret,
      options.nowMs,
    ) ?? resolveClientIp(c, options.trustProxy)
  );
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
    if (fly) return normalizeClientIp(fly);
    if (forwarded) return normalizeClientIp(forwarded);
  }
  const env: unknown = c.env;
  return isRecord(env) && typeof env.remoteAddress === "string"
    ? normalizeClientIp(env.remoteAddress)
    : "unknown";
}
