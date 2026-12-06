import { DEFAULT_WEB_ORIGIN } from "./env";

export const NO_STORE_HEADERS: Readonly<Record<string, string>> = {
  "Cache-Control": "no-store, private, max-age=0",
  Vary: "Cookie",
};

export function getCanonicalWebOrigin(): string {
  const raw = process.env.NECH_WEB_ORIGIN ?? DEFAULT_WEB_ORIGIN;
  return new URL(raw).origin;
}

export type OriginCheckResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: 403; readonly message: string };

export function assertSameOriginMutation(
  request: Request,
  canonicalOrigin: string = getCanonicalWebOrigin(),
): OriginCheckResult {
  const originHeader = request.headers.get("origin");
  if (originHeader === null || originHeader.trim() === "") {
    return {
      ok: false,
      status: 403,
      message: "cross-origin write rejected",
    };
  }
  let parsedOrigin: string;
  try {
    parsedOrigin = new URL(originHeader).origin;
  } catch {
    return {
      ok: false,
      status: 403,
      message: "cross-origin write rejected",
    };
  }
  if (parsedOrigin !== canonicalOrigin) {
    return {
      ok: false,
      status: 403,
      message: "cross-origin write rejected",
    };
  }
  return { ok: true };
}
