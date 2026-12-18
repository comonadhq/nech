import type { Result } from "@nech/auth";

const databaseSettings = new Set([
  "DATABASE_URL",
  "DATABASE_DIRECT_URL",
  "WORKER_DATABASE_URL",
  "NECH_RESTORE_ADMIN_DATABASE_URL",
]);
const londonHost = /^[a-z0-9-]+\.(?:lhr\.fly\.dev|lhr1\.vercel\.app)$/u;
const nechHost = /^(?:(?:app|api|docs|status)\.)?nech\.ai$/u;
const scannerHost =
  /^(?:[a-z0-9-]+\.(?:lhr\.fly\.dev|lhr1\.vercel\.app)|scanner\.nech\.ai|nech-scanner\.fly\.dev)$/u;
const otlpHost =
  /^(?:[a-z0-9-]+\.(?:lhr\.fly\.dev|lhr1\.vercel\.app)|otlp-gateway-prod-eu-(?:west-[123]|central-1|north-1|south-[12])\.grafana\.net)$/u;
const aiGatewayHost = /^(?:eu\.)?ai-gateway\.vercel\.sh$/u;
const upstashRegionalHostPattern = /^[a-z0-9-]+\.upstash\.io$/u;
const processorHosts = new Map<string, RegExp | null>([
  ["AI_GATEWAY_URL", aiGatewayHost],
  ["NECH_AV_SCANNER_URL", scannerHost],
  ["OTEL_EXPORTER_OTLP_ENDPOINT", otlpHost],
  ["UPSTASH_REDIS_REST_URL", /^eu[12]-[a-z0-9-]+\.upstash\.io$/u],
  ["SENTRY_DSN", /^o\d+\.ingest\.de\.sentry\.io$/u],
]);
const originSettings = [
  "SUPABASE_URL",
  "NECH_STORAGE_URL",
  "DATABASE_URL",
  "DATABASE_DIRECT_URL",
  "WORKER_DATABASE_URL",
  "NECH_RESTORE_ADMIN_DATABASE_URL",
  "TRIGGER_API_URL",
  "NECH_TRIGGER_API_URL",
  "NECH_PUBLIC_APP_URL",
  ...processorHosts.keys(),
];
const allowedSupabaseRegions = new Set([
  "eu-west-1",
  "eu-west-2",
  "eu-west-3",
  "eu-central-1",
  "eu-north-1",
  "eu-south-1",
  "eu-south-2",
]);
const poolerHostPattern =
  /^aws-[0-9]+-(eu-(?:west-[123]|central-1|north-1|south-[12]))\.pooler\.supabase\.com$/u;
const supabaseProjectRefPattern = /^[a-z0-9]{6,32}$/u;
const forbiddenDatabaseQueryKeys = new Set([
  "host",
  "hostaddr",
  "hostname",
  "service",
  "servicefile",
]);

function hasControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isPrintableAscii(value: string): boolean {
  if (value.length === 0) return false;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x21 || code > 0x7e) return false;
  }
  return true;
}

function parseCleanUrl(raw: string): URL | null {
  if (raw !== raw.trim() || hasControlChar(raw)) return null;
  return URL.parse(raw);
}

function isValidDatabaseUrl(raw: string, url: URL): boolean {
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    raw.includes("#") ||
    url.hostname.length === 0 ||
    /[,%\\/\s]/u.test(url.hostname)
  )
    return false;
  const schemePrefix = url.protocol + "//";
  if (
    !raw.toLowerCase().startsWith(schemePrefix) ||
    raw.indexOf("://") !== url.protocol.length - 1
  )
    return false;
  const rest = raw.slice(schemePrefix.length);
  const end = rest.search(/[/?]/u);
  const authority = end === -1 ? rest : rest.slice(0, end);
  const at = authority.lastIndexOf("@");
  const hostPort = authority.slice(at + 1);
  if (
    !isPrintableAscii(hostPort) ||
    hostPort.toLowerCase() !== url.host.toLowerCase()
  )
    return false;
  for (const key of url.searchParams.keys()) {
    if (forbiddenDatabaseQueryKeys.has(key.toLowerCase())) return false;
  }
  return true;
}

export interface ResidencyReport {
  readonly enforced: boolean;
  readonly origins: readonly {
    readonly setting: string;
    readonly origin: string | null;
  }[];
}
export interface ResidencyViolation {
  readonly setting: string;
  readonly reason: "invalid_url" | "region_outside_allow_list";
}

function collectVerifiedSupabaseRefs(
  env: Readonly<Record<string, string | undefined>>,
): ReadonlySet<string> {
  const refs = new Set<string>();
  const declaredRef =
    env.NECH_RESIDENCY_SUPABASE_PROJECT_REF?.trim().toLowerCase();
  const declaredRegion =
    env.NECH_RESIDENCY_SUPABASE_REGION?.trim().toLowerCase();
  if (
    declaredRef !== undefined &&
    declaredRegion !== undefined &&
    supabaseProjectRefPattern.test(declaredRef) &&
    allowedSupabaseRegions.has(declaredRegion)
  ) {
    refs.add(declaredRef);
  }
  for (const setting of databaseSettings) {
    const raw = env[setting];
    if (raw === undefined) continue;
    const url = parseCleanUrl(raw);
    if (
      url === null ||
      !isValidDatabaseUrl(raw, url) ||
      !poolerHostPattern.test(url.hostname.toLowerCase())
    )
      continue;
    let user: string;
    try {
      user = decodeURIComponent(url.username);
    } catch {
      continue;
    }
    const match = /^[a-z0-9_-]+\.([a-z0-9]{6,32})$/u.exec(user.toLowerCase());
    if (match?.[1] !== undefined) refs.add(match[1]);
  }
  return refs;
}

function resolveVerifiedUpstashHost(
  env: Readonly<Record<string, string | undefined>>,
): string | null {
  const host = env.NECH_RESIDENCY_UPSTASH_HOST?.trim().toLowerCase();
  const region = env.NECH_RESIDENCY_UPSTASH_REGION?.trim().toLowerCase();
  if (
    host !== undefined &&
    region !== undefined &&
    upstashRegionalHostPattern.test(host) &&
    allowedSupabaseRegions.has(region)
  ) {
    return host;
  }
  return null;
}

function regionalHost(
  setting: string,
  host: string,
  verifiedSupabaseRefs: ReadonlySet<string>,
  verifiedUpstashHost: string | null,
): boolean {
  const normalized = host.toLowerCase();
  if (
    setting === "UPSTASH_REDIS_REST_URL" &&
    verifiedUpstashHost !== null &&
    normalized === verifiedUpstashHost
  ) {
    return true;
  }
  const processor = processorHosts.get(setting);
  if (processor !== undefined) return processor?.test(normalized) ?? false;
  if (
    /^(?:eu-(?:west-[123]|central-1|north-1|south-[12]))\.supabase\.co$/u.test(
      normalized,
    ) ||
    poolerHostPattern.test(normalized) ||
    normalized === "api.eu.trigger.dev" ||
    normalized === "api.trigger.dev" ||
    londonHost.test(normalized) ||
    (setting === "NECH_PUBLIC_APP_URL" && nechHost.test(normalized))
  )
    return true;
  if (setting === "SUPABASE_URL" || setting === "NECH_STORAGE_URL") {
    const match = /^([a-z0-9]{6,32})\.supabase\.co$/u.exec(normalized);
    return match?.[1] !== undefined && verifiedSupabaseRefs.has(match[1]);
  }
  if (databaseSettings.has(setting)) {
    const match = /^db\.([a-z0-9]{6,32})\.supabase\.co$/u.exec(normalized);
    return match?.[1] !== undefined && verifiedSupabaseRefs.has(match[1]);
  }
  return false;
}

export function validateResidency(
  env: Readonly<Record<string, string | undefined>>,
): Result<ResidencyReport, ResidencyViolation> {
  const enforced = env.NECH_RESIDENCY_ENFORCE?.toLowerCase() === "true";
  const verifiedSupabaseRefs = collectVerifiedSupabaseRefs(env);
  const verifiedUpstashHost = resolveVerifiedUpstashHost(env);
  const origins = [];
  for (const setting of originSettings) {
    const raw = env[setting];
    if (raw === undefined) continue;
    const url = parseCleanUrl(raw);
    const isDatabase = databaseSettings.has(setting);
    const databaseValid =
      url !== null && isDatabase && isValidDatabaseUrl(raw, url);
    const testHost =
      env.NODE_ENV === "test" &&
      url !== null &&
      (!isDatabase || databaseValid) &&
      (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.hostname.endsWith(".test"));
    const processor = processorHosts.has(setting);
    const authority = /^https?:\/\/([^/?#]+)/iu.exec(raw)?.[1];
    const hostPort = authority?.slice(authority.lastIndexOf("@") + 1);
    const processorValid =
      !processor ||
      (url !== null &&
        authority !== undefined &&
        hostPort !== undefined &&
        isPrintableAscii(hostPort) &&
        (hostPort.toLowerCase() === url.host ||
          hostPort.toLowerCase() ===
            url.host + (url.protocol === "https:" ? ":443" : ":80")) &&
        !raw.includes("\\") &&
        !raw.includes("#") &&
        (setting === "SENTRY_DSN" || !authority.includes("@")) &&
        !Array.from(url.searchParams.keys()).some((key) =>
          forbiddenDatabaseQueryKeys.has(key.toLowerCase()),
        ));
    const valid =
      url !== null &&
      processorValid &&
      (isDatabase
        ? databaseValid
        : url.protocol === "https:" || (testHost && url.protocol === "http:"));
    origins.push({
      setting,
      origin:
        processorValid && url?.host ? url.protocol + "//" + url.host : null,
    });
    if (enforced) {
      if (!valid)
        return { ok: false, error: { setting, reason: "invalid_url" } };
      if (
        !testHost &&
        !regionalHost(
          setting,
          url.hostname,
          verifiedSupabaseRefs,
          verifiedUpstashHost,
        )
      )
        return {
          ok: false,
          error: { setting, reason: "region_outside_allow_list" },
        };
    }
  }
  return { ok: true, value: { enforced, origins } };
}
