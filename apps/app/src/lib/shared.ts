import type { CookieOptions } from "@supabase/ssr";

export interface CookieToSet {
  readonly name: string;
  readonly value: string;
  readonly options: CookieOptions;
}

export function isRecord(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function readFirst(
  value: string | readonly string[] | undefined,
): string | undefined {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value[0];
  return undefined;
}

export function readApiError(payload: unknown, fallback: string): string {
  if (
    isRecord(payload) &&
    isRecord(payload.error) &&
    typeof payload.error.message === "string"
  ) {
    return payload.error.message;
  }
  return fallback;
}

export async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

export function isRetryableAuthError(error: unknown): boolean {
  if (!isRecord(error)) return false;
  const name = typeof error.name === "string" ? error.name : "";
  const message =
    typeof error.message === "string" ? error.message.toLowerCase() : "";
  if (
    name === "AuthSessionMissingError" ||
    message.includes("session missing")
  ) {
    return false;
  }
  if (name === "AuthRetryableFetchError") {
    return true;
  }
  const status = typeof error.status === "number" ? error.status : 0;
  return status >= 500 || status === 0;
}

export function hardenSessionCookieOptions(
  options: CookieOptions,
  canonicalOrigin: string,
): CookieOptions {
  return {
    ...options,
    path: options.path ?? "/",
    httpOnly: true,
    sameSite: options.sameSite ?? "lax",
    secure: canonicalOrigin.startsWith("https:")
      ? true
      : options.secure === true,
  };
}

export function mergeCookies(
  target: CookieToSet[],
  incoming: readonly CookieToSet[],
): void {
  for (const cookie of incoming) {
    const existingIndex = target.findIndex((item) => item.name === cookie.name);
    if (existingIndex >= 0) {
      target[existingIndex] = cookie;
    } else {
      target.push(cookie);
    }
  }
}
