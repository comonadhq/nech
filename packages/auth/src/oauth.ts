import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  hashBearerToken,
  MCP_ACCESS_TOKEN_PREFIX,
  OAUTH_CODE_PREFIX,
  OAUTH_REFRESH_TOKEN_PREFIX,
} from "./principal";

export type OAuthTokenPrefix =
  | typeof MCP_ACCESS_TOKEN_PREFIX
  | typeof OAUTH_CODE_PREFIX
  | typeof OAUTH_REFRESH_TOKEN_PREFIX;

export interface GeneratedOAuthToken {
  readonly rawToken: string;
  readonly tokenHash: string;
  readonly tokenHint: string;
}

const PKCE_VERIFIER_PATTERN = /^[A-Za-z0-9._~-]{43,128}$/;
const PKCE_S256_CHALLENGE_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const OAUTH_RANDOM_PART_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateOAuthToken(
  prefix: OAuthTokenPrefix,
): GeneratedOAuthToken {
  const randomPart = randomBytes(32).toString("base64url");
  if (!OAUTH_RANDOM_PART_PATTERN.test(randomPart)) {
    throw new Error("generated OAuth token failed format check");
  }
  const rawToken = `${prefix}${randomPart}`;
  return {
    rawToken,
    tokenHash: hashBearerToken(rawToken),
    tokenHint: rawToken.slice(-4),
  };
}

export function isValidPkceVerifier(verifier: string): boolean {
  return PKCE_VERIFIER_PATTERN.test(verifier);
}

export function isValidPkceS256Challenge(challenge: string): boolean {
  return PKCE_S256_CHALLENGE_PATTERN.test(challenge);
}

export function computePkceS256Challenge(verifier: string): string {
  return createHash("sha256").update(verifier, "ascii").digest("base64url");
}

export function verifyPkceS256Challenge(
  verifier: string,
  expectedChallenge: string,
): boolean {
  if (
    !isValidPkceVerifier(verifier) ||
    !isValidPkceS256Challenge(expectedChallenge)
  ) {
    return false;
  }
  const computed = computePkceS256Challenge(verifier);
  const computedBytes = Buffer.from(computed, "ascii");
  const expectedBytes = Buffer.from(expectedChallenge, "ascii");
  if (computedBytes.length !== expectedBytes.length) {
    return false;
  }
  return timingSafeEqual(computedBytes, expectedBytes);
}
