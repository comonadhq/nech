import { AI_SETUP_GUIDE_PATH, NECH_WEBSITE_URL } from "@nech/contracts";

export const DEFAULT_WEB_ORIGIN = "http://localhost:3700";
export const DEFAULT_API_BASE_URL = "http://127.0.0.1:3701";
export const PRODUCTION_API_ORIGIN = "https://api.nech.ai";
export const DEFAULT_DOCS_ORIGIN = "http://127.0.0.1:3702";
export const PRODUCTION_DOCS_ORIGIN = "https://docs.nech.ai";
export const DEFAULT_SUPABASE_URL = "http://127.0.0.1:55321";

export type PublicApiUrlResult =
  | { readonly ok: true; readonly origin: string }
  | { readonly ok: false; readonly reason: string };

export function getSupabaseUrl(): string {
  const raw =
    process.env.NEXT_PUBLIC_SUPABASE_URL ??
    process.env.SUPABASE_URL ??
    DEFAULT_SUPABASE_URL;
  return new URL(raw).origin;
}

export function getSupabaseAnonKey(): string {
  const raw =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??
    process.env.SUPABASE_ANON_KEY ??
    "";
  if (raw.trim() === "") {
    throw new Error(
      "NEXT_PUBLIC_SUPABASE_ANON_KEY or SUPABASE_ANON_KEY is required",
    );
  }
  return raw.trim();
}

export function getApiBaseUrl(): string {
  const raw = process.env.NECH_API_URL ?? DEFAULT_API_BASE_URL;
  return new URL(raw).origin;
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === "127.0.0.1" ||
    hostname === "localhost" ||
    hostname === "::1" ||
    hostname === "[::1]"
  );
}

function isExplicitLoopbackHttpOrigin(
  rawWebOrigin: string | undefined,
): boolean {
  if (rawWebOrigin === undefined || rawWebOrigin.trim() === "") return false;
  try {
    const parsed = new URL(rawWebOrigin.trim());
    return parsed.protocol === "http:" && isLoopbackHostname(parsed.hostname);
  } catch {
    return false;
  }
}

export function resolvePublicApiUrl(
  env: Readonly<Record<string, string | undefined>> = process.env,
): PublicApiUrlResult {
  const isProduction = env.NODE_ENV === "production";
  const configured = (env.NECH_PUBLIC_API_URL ?? env.NECH_API_URL ?? "").trim();
  const raw =
    configured !== "" ? configured : isProduction ? "" : DEFAULT_API_BASE_URL;
  if (raw === "") {
    return {
      ok: false,
      reason:
        "NECH_PUBLIC_API_URL or NECH_API_URL must be configured in production",
    };
  }
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { ok: false, reason: "invalid public API URL" };
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return {
      ok: false,
      reason: "public API URL must not embed credentials",
    };
  }
  if (isProduction) {
    const allowLocalHttp =
      parsed.protocol === "http:" &&
      isLoopbackHostname(parsed.hostname) &&
      isExplicitLoopbackHttpOrigin(env.NECH_WEB_ORIGIN);
    if (parsed.protocol !== "https:" && !allowLocalHttp) {
      return {
        ok: false,
        reason: "public API URL must use https in production",
      };
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      reason: "public API URL must use http or https",
    };
  }
  return { ok: true, origin: parsed.origin };
}

export function resolveDocsOrigin(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  const isProduction = env.NODE_ENV === "production";
  const fallback = isProduction ? PRODUCTION_DOCS_ORIGIN : DEFAULT_DOCS_ORIGIN;
  const configured = (env.NECH_DOCS_ORIGIN ?? "").trim();
  const raw = configured !== "" ? configured : fallback;
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return fallback;
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return fallback;
  }
  if (isProduction) {
    const allowLocalHttp =
      parsed.protocol === "http:" &&
      isLoopbackHostname(parsed.hostname) &&
      isExplicitLoopbackHttpOrigin(env.NECH_WEB_ORIGIN);
    if (parsed.protocol !== "https:" && !allowLocalHttp) {
      return fallback;
    }
  } else if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return fallback;
  }
  return parsed.origin;
}

export function resolvePublicSnippetApiOrigin(
  env: Readonly<Record<string, string | undefined>> = process.env,
): string {
  if (env.NODE_ENV === "production") {
    const publicOnly = resolvePublicApiUrl({
      NODE_ENV: env.NODE_ENV,
      NECH_PUBLIC_API_URL: env.NECH_PUBLIC_API_URL,
      NECH_WEB_ORIGIN: env.NECH_WEB_ORIGIN,
    });
    if (publicOnly.ok) {
      return publicOnly.origin;
    }
    if (
      isExplicitLoopbackHttpOrigin(env.NECH_WEB_ORIGIN) &&
      isExplicitLoopbackHttpOrigin(env.NECH_API_URL)
    ) {
      const loopbackResolved = resolvePublicApiUrl(env);
      if (loopbackResolved.ok) {
        return loopbackResolved.origin;
      }
    }
    return PRODUCTION_API_ORIGIN;
  }
  const resolved = resolvePublicApiUrl(env);
  if (resolved.ok) {
    return resolved.origin;
  }
  return DEFAULT_API_BASE_URL;
}

export interface AiSetupLinks {
  readonly guideUrl: string;
  readonly mcpUrl: string;
  readonly docsUrl: string;
}

export function resolveAiSetupLinks(
  env: Readonly<Record<string, string | undefined>> = process.env,
): AiSetupLinks {
  const docsOrigin = resolveDocsOrigin(env);
  const siteOrigin = isExplicitLoopbackHttpOrigin(docsOrigin)
    ? docsOrigin
    : NECH_WEBSITE_URL;
  return {
    guideUrl: `${siteOrigin}${AI_SETUP_GUIDE_PATH}`,
    mcpUrl: `${resolvePublicSnippetApiOrigin(env)}/mcp`,
    docsUrl: `${siteOrigin}/docs/api`,
  };
}

export function buildRealtimeStreamUrl(
  publicApiOrigin: string,
  conversationId?: string | null,
): string {
  const url = new URL("/v1/realtime/events", publicApiOrigin);
  if (conversationId !== undefined && conversationId !== null) {
    url.searchParams.set("conversationId", conversationId);
  }
  return url.toString();
}
