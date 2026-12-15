export const CONNECT_TOKEN_HEADER = "x-nech-connect-token";
export const CONNECT_PLACEHOLDER = "_";
export const CONNECT_TOKEN_PATTERN = /^nech_inv_[A-Za-z0-9_-]{43}$/;
export interface ConnectRequestShape {
  readonly method: string;
  readonly pathname: string;
  readonly accept: string | null;
}
export type ConnectRoute =
  | { readonly kind: "page"; readonly token: string }
  | { readonly kind: "manifest"; readonly token: string }
  | { readonly kind: "passthrough" }
  | { readonly kind: "not_found" }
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

export function acceptsJson(accept: string | null): boolean {
  return (accept ?? "")
    .split(",")
    .some(
      (range) =>
        range.split(";", 1)[0]?.trim().toLowerCase() === "application/json",
    );
}

export function classifyConnectRequest({
  method,
  pathname,
  accept,
}: ConnectRequestShape): ConnectRoute {
  const prefix = "/connect/";
  if (pathname === prefix + CONNECT_PLACEHOLDER) return { kind: "passthrough" };
  const token = pathname.slice(prefix.length);
  if (!pathname.startsWith(prefix) || !CONNECT_TOKEN_PATTERN.test(token))
    return { kind: "not_found" };
  if (method !== "GET" && method !== "HEAD")
    return { kind: "method_not_allowed" };
  return acceptsJson(accept)
    ? { kind: "manifest", token }
    : { kind: "page", token };
}

export function connectHeadersFor(route: ConnectRoute): ConnectHeaderSet {
  return route.kind === "method_not_allowed"
    ? { ...CONNECT_RESPONSE_HEADERS, Allow: "GET, HEAD" }
    : CONNECT_RESPONSE_HEADERS;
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
