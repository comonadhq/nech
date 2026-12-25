import { createHmac } from "node:crypto";
import { join, resolve } from "node:path";
import { createHs256JwtVerifier, type HumanJwtVerifier } from "@nech/auth";
import { stackSetting } from "../../../tooling/stack-settings";

export const REPO_ROOT = resolve(import.meta.dir, "..", "..", "..");
export const SUPABASE_WORKDIR = join(REPO_ROOT, "packages", "supabase");

export const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");

export const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");

export const WORKER_RUNTIME_URL = stackSetting("NECH_TEST_WORKER_DB_URL");

export const ANON_KEY =
  process.env.NECH_TEST_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

export function readLocalSupabaseJwtSecret(): string {
  return stackSetting("NECH_TEST_SUPABASE_JWT_SECRET");
}

export interface LocalSupabaseStorageEnv {
  readonly url: string;
  readonly serviceRoleKey: string;
  readonly anonKey: string;
}

export function readLocalSupabaseStorageEnv(): LocalSupabaseStorageEnv {
  const env = {
    NECH_STORAGE_URL: process.env.NECH_STORAGE_URL ?? process.env.SUPABASE_URL,
    NECH_STORAGE_SERVICE_KEY:
      process.env.NECH_STORAGE_SERVICE_KEY ??
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  };
  return {
    url: stackSetting("NECH_STORAGE_URL", env),
    serviceRoleKey: stackSetting("NECH_STORAGE_SERVICE_KEY", env),
    anonKey: ANON_KEY,
  };
}

export function readLocalRestUrl(): string {
  return (
    process.env.NECH_TEST_REST_URL ??
    `${readLocalSupabaseStorageEnv().url}/rest/v1`
  );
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
