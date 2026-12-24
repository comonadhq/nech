import { connectFormatOf, type ConnectFormat } from "@nech/contracts";

export const CONNECT_TOKEN_HEADER = "x-nech-connect-token";
export const CONNECT_PLACEHOLDER = "_";
export const CONNECT_TOKEN_PATTERN = /^nech_inv_[A-Za-z0-9_-]{43}$/;
export const GUIDE_CONTENT_TYPE = "text/plain; charset=utf-8";
export interface ConnectRequestShape {
  readonly method: string;
  readonly pathname: string;
  readonly accept: string | null;
}
export type ConnectRoute =
  | { readonly kind: ConnectFormat; readonly token: string }
  | { readonly kind: "passthrough" }
  | { readonly kind: "not_found"; readonly format: ConnectFormat }
  | { readonly kind: "method_not_allowed" };
export type ConnectHeaderSet = Readonly<Record<string, string>>;
export const CONNECT_RESPONSE_HEADERS: ConnectHeaderSet = {
  "Cache-Control": "no-store, private, max-age=0",
  Pragma: "no-cache",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "frame-ancestors 'none'",
};
export const INVITATION_UNAVAILABLE = {
  error: { code: "INVITE_UNAVAILABLE", message: "invitation is unavailable" },
} as const;

export function classifyConnectRequest({
  method,
  pathname,
  accept,
}: ConnectRequestShape): ConnectRoute {
  const prefix = "/connect/";
  if (pathname === prefix + CONNECT_PLACEHOLDER) return { kind: "passthrough" };
  const token = pathname.slice(prefix.length);
  const reads = method === "GET" || method === "HEAD";
  const format = connectFormatOf(accept);
  if (!pathname.startsWith(prefix) || !CONNECT_TOKEN_PATTERN.test(token))
    return { kind: "not_found", format: reads ? format : "manifest" };
  return reads ? { kind: format, token } : { kind: "method_not_allowed" };
}

export function connectHeadersFor(route: ConnectRoute): ConnectHeaderSet {
  const headers = { ...CONNECT_RESPONSE_HEADERS, Vary: "Accept" };
  return route.kind === "method_not_allowed"
    ? { ...headers, Allow: "GET, HEAD" }
    : headers;
}

export function clientKeyOf(headers: Headers): string {
  return (
    headers.get("x-real-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",", 1)[0]?.trim() ||
    "unknown"
  );
}
export type ClientLimiter = (clientKey: string) => number;
export function createClientLimiter({
  maxRequests,
  windowMs,
  maxEntries,
  now,
}: {
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly maxEntries: number;
  readonly now: () => number;
}): ClientLimiter {
  const hits = new Map<string, number[]>();
  return (key) => {
    const time = now();
    const recent = (hits.get(key) ?? []).filter((hit) => hit > time - windowMs);
    if (recent.length >= maxRequests)
      return Math.max(
        1,
        Math.ceil(((recent[0] ?? time) + windowMs - time) / 1000),
      );
    hits.delete(key);
    if (hits.size >= maxEntries) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    hits.set(key, [...recent, time]);
    return 0;
  };
}
