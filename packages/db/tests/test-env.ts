import { createHmac } from "node:crypto";
import { join, resolve } from "node:path";
import { createHs256JwtVerifier, type HumanJwtVerifier } from "@nech/auth";

export const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
export const SUPABASE_WORKDIR = join(REPO_ROOT, "packages", "supabase");

export const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";

export const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

export const WORKER_RUNTIME_URL =
  process.env.NECH_TEST_WORKER_DB_URL ??
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";

export const REST_URL =
  process.env.NECH_TEST_REST_URL ?? "http://127.0.0.1:55321/rest/v1";

export const ANON_KEY =
  process.env.NECH_TEST_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

export function readLocalSupabaseJwtSecret(): string {
  const fromEnv = process.env.NECH_TEST_SUPABASE_JWT_SECRET;
  if (fromEnv !== undefined && fromEnv.trim() !== "") return fromEnv;
  const proc = Bun.spawnSync(
    ["supabase", "status", "--workdir", SUPABASE_WORKDIR, "--output", "json"],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) {
    throw new Error(
      `failed to read local supabase status: ${proc.stderr.toString()}`,
    );
  }
  const stdout = proc.stdout.toString();
  const jsonStart = stdout.indexOf("{");
  const parsed: unknown = JSON.parse(
    jsonStart >= 0 ? stdout.slice(jsonStart) : stdout,
  );
  if (
    typeof parsed === "object" &&
    parsed !== null &&
    "JWT_SECRET" in parsed &&
    typeof parsed.JWT_SECRET === "string" &&
    parsed.JWT_SECRET.length > 0
  ) {
    return parsed.JWT_SECRET;
  }
  throw new Error("supabase status JSON missing JWT_SECRET");
}

export const TEST_JWT_SECRET = "nech-local-test-jwt-secret-key-32b";
export const TEST_JWT_ISSUER = "http://127.0.0.1:55321/auth/v1";
export const TEST_JWT_AUDIENCE = "authenticated";

export function createTestHumanJwtVerifier(): HumanJwtVerifier {
  return createHs256JwtVerifier({
    secret: TEST_JWT_SECRET,
    issuer: TEST_JWT_ISSUER,
    audience: TEST_JWT_AUDIENCE,
  });
}

export function signTestJwt(
  payload: Readonly<Record<string, unknown>>,
  secret: string = TEST_JWT_SECRET,
  header: Readonly<Record<string, unknown>> = { alg: "HS256", typ: "JWT" },
): string {
  const encodedHeader = Buffer.from(JSON.stringify(header), "utf8").toString(
    "base64url",
  );
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", secret)
    .update(`${encodedHeader}.${encodedPayload}`, "utf8")
    .digest("base64url");
  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

export function signHumanTestJwt(
  userId: string,
  expiresInSeconds: number = 3600,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return signTestJwt({
    sub: userId,
    iss: TEST_JWT_ISSUER,
    aud: TEST_JWT_AUDIENCE,
    role: "authenticated",
    iat: nowSec,
    exp: nowSec + expiresInSeconds,
  });
}
