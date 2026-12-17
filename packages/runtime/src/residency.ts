import type { Result } from "@nech/auth";

const originSettings = [
  "SUPABASE_URL",
  "NECH_STORAGE_URL",
  "DATABASE_URL",
  "WORKER_DATABASE_URL",
  "NECH_TRIGGER_API_URL",
  "NECH_PUBLIC_APP_URL",
];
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

function regionalHost(host: string): boolean {
  return (
    /^(?:eu-(?:west-[123]|central-1|north-1|south-[12]))\.supabase\.co$/u.test(
      host,
    ) ||
    /^aws-[0-9]+-eu-(?:west-[123]|central-1|north-1|south-[12])\.pooler\.supabase\.com$/u.test(
      host,
    ) ||
    host === "api.eu.trigger.dev" ||
    /^[a-z0-9-]+\.lhr\.fly\.dev$/u.test(host) ||
    /^[a-z0-9-]+\.lhr1\.vercel\.app$/u.test(host)
  );
}

export function validateResidency(
  env: Readonly<Record<string, string | undefined>>,
): Result<ResidencyReport, ResidencyViolation> {
  const enforced = env.NECH_RESIDENCY_ENFORCE?.toLowerCase() === "true";
  const origins = [];
  for (const setting of originSettings) {
    const raw = env[setting];
    if (raw === undefined) continue;
    const url = URL.parse(raw);
    const testHost =
      env.NODE_ENV === "test" &&
      url !== null &&
      (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
        url.hostname.endsWith(".test"));
    const valid =
      url !== null &&
      (setting === "DATABASE_URL" || setting === "WORKER_DATABASE_URL"
        ? ["postgres:", "postgresql:"].includes(url.protocol)
        : url.protocol === "https:" || (testHost && url.protocol === "http:"));
    origins.push({
      setting,
      origin: url?.host ? url.protocol + "//" + url.host : null,
    });
    if (enforced) {
      if (!valid)
        return { ok: false, error: { setting, reason: "invalid_url" } };
      if (!testHost && !regionalHost(url.hostname))
        return {
          ok: false,
          error: { setting, reason: "region_outside_allow_list" },
        };
    }
  }
  return { ok: true, value: { enforced, origins } };
}
