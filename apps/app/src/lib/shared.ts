import {
  extractAvatarInitials,
  isApiErrorCode,
  type ApiErrorDto,
} from "@nech/contracts";
import type { CookieOptions } from "@supabase/ssr";
import { UUID_PATTERN } from "./return-url";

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

export type ApiErrorView = ApiErrorDto;

export function readApiErrorDto(payload: unknown): ApiErrorView | null {
  if (!isRecord(payload) || !isRecord(payload.error)) return null;
  const { code, message, details } = payload.error;
  if (!isApiErrorCode(code) || typeof message !== "string") return null;
  if (code !== "MEMORY_VERSION_CONFLICT") return { code, message };
  if (
    !isRecord(details) ||
    Object.keys(details).length !== 2 ||
    typeof details.memoryId !== "string" ||
    !UUID_PATTERN.test(details.memoryId) ||
    typeof details.currentVersion !== "number" ||
    !Number.isSafeInteger(details.currentVersion) ||
    details.currentVersion < 1
  ) {
    return { code: "CONFLICT", message };
  }
  return {
    code,
    message,
    details: {
      memoryId: details.memoryId,
      currentVersion: details.currentVersion,
    },
  };
}

export const COPY_FAILED_WORDS =
  "The browser did not copy the text. Select the text and copy it.";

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

export function describeConnectLimit(retryAfter: string | null): string {
  return retryAfter === null
    ? "Too many people use this service now. Try again in one minute."
    : `Too many people use this service now. Try again in ${retryAfter} seconds.`;
}

export function formatUtcDateTime(iso: string | null): string {
  if (iso === null) return "None";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

export function initialsFor(name: string): string {
  return extractAvatarInitials(name);
}

export function formatUtcTime(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}
