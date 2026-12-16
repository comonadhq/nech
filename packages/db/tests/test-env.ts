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
  const status = readLocalSupabaseStatusJson();
  if (typeof status.JWT_SECRET === "string" && status.JWT_SECRET.length > 0) {
    return status.JWT_SECRET;
  }
  throw new Error("supabase status JSON missing JWT_SECRET");
}

export interface LocalSupabaseStorageEnv {
  readonly url: string;
  readonly serviceRoleKey: string;
  readonly secretKey: string;
  readonly anonKey: string;
}

function readLocalSupabaseStatusJson(): Readonly<Record<string, unknown>> {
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
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("supabase status did not return a JSON object");
  }
  const record: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(parsed)) {
    record[key] = value;
  }
  return record;
}

export function readLocalSupabaseStorageEnv(): LocalSupabaseStorageEnv {
  const envUrl = process.env.NECH_STORAGE_URL ?? process.env.SUPABASE_URL;
  const envKey =
    process.env.NECH_STORAGE_SERVICE_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (
    envUrl !== undefined &&
    envUrl.trim() !== "" &&
    envKey !== undefined &&
    envKey.trim() !== ""
  ) {
    return {
      url: envUrl.trim(),
      serviceRoleKey: envKey.trim(),
      secretKey: envKey.trim(),
      anonKey: ANON_KEY,
    };
  }
  const status = readLocalSupabaseStatusJson();
  const url =
    typeof status.API_URL === "string" && status.API_URL.length > 0
      ? status.API_URL
      : "http://127.0.0.1:55321";
  const serviceRoleKey =
    typeof status.SERVICE_ROLE_KEY === "string" &&
    status.SERVICE_ROLE_KEY.length > 0
      ? status.SERVICE_ROLE_KEY
      : "";
  const secretKey =
    typeof status.SECRET_KEY === "string" && status.SECRET_KEY.length > 0
      ? status.SECRET_KEY
      : serviceRoleKey;
  const anonKey =
    typeof status.ANON_KEY === "string" && status.ANON_KEY.length > 0
      ? status.ANON_KEY
      : ANON_KEY;
  if (serviceRoleKey === "" && secretKey === "") {
    throw new Error("supabase status JSON missing SERVICE_ROLE_KEY/SECRET_KEY");
  }
  return {
    url,
    serviceRoleKey: serviceRoleKey || secretKey,
    secretKey,
    anonKey,
  };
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
  email?: string,
): string {
  const nowSec = Math.floor(Date.now() / 1000);
  return signTestJwt({
    sub: userId,
    email,
    iss: TEST_JWT_ISSUER,
    aud: TEST_JWT_AUDIENCE,
    role: "authenticated",
    iat: nowSec,
    exp: nowSec + expiresInSeconds,
  });
}
