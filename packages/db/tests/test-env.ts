import { createHmac } from "node:crypto";
import { createHs256JwtVerifier, type HumanJwtVerifier } from "@nech/auth";

export const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";

export const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

export const REST_URL =
  process.env.NECH_TEST_REST_URL ?? "http://127.0.0.1:55321/rest/v1";

export const ANON_KEY =
  process.env.NECH_TEST_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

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
