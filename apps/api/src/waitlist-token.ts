import {
  SECRET_AUTH_TAG_BYTES,
  SECRET_IV_BYTES,
  type SecretCipher,
  type SecretEnvelope,
} from "@nech/auth";
import { parseWaitlistIntake, WAITLIST_LIMITS } from "@nech/contracts";
import type { WaitlistClaim } from "@nech/protocols";
import { isRecord } from "@nech/runtime";

const TOKEN_VERSION = "v1";
const CIPHERTEXT_START = SECRET_IV_BYTES + SECRET_AUTH_TAG_BYTES;

function encodeEnvelope(envelope: SecretEnvelope): string {
  const { keyId, iv, authTag, ciphertext } = envelope;
  const sealed = Buffer.concat([iv, authTag, ciphertext]).toString("base64url");
  return `${TOKEN_VERSION}.${keyId}.${sealed}`;
}

function decodeEnvelope(token: string): SecretEnvelope | null {
  const [version, keyId, sealed, ...rest] = token.split(".");
  if (version !== TOKEN_VERSION || rest.length > 0) return null;
  if (keyId === undefined || sealed === undefined) return null;
  const bytes = Buffer.from(sealed, "base64url");
  if (bytes.toString("base64url") !== sealed) return null;
  return {
    keyId,
    iv: bytes.subarray(0, SECRET_IV_BYTES),
    authTag: bytes.subarray(SECRET_IV_BYTES, CIPHERTEXT_START),
    ciphertext: bytes.subarray(CIPHERTEXT_START),
  };
}

function parseClaim(plaintext: Buffer): WaitlistClaim | null {
  const payload: unknown = JSON.parse(plaintext.toString("utf8"));
  if (!isRecord(payload) || typeof payload.submittedAtMs !== "number")
    return null;
  const intake = parseWaitlistIntake({ ...payload, website: "" });
  return intake.kind === "signup"
    ? { ...intake.signup, submittedAtMs: payload.submittedAtMs }
    : null;
}

export function sealWaitlistToken(
  cipher: SecretCipher,
  claim: WaitlistClaim,
): string {
  const sealed = cipher.sealWaitlistClaim(Buffer.from(JSON.stringify(claim)));
  if (!sealed.ok) throw new Error(sealed.error.reason);
  return encodeEnvelope(sealed.value);
}

export function openWaitlistToken(
  cipher: SecretCipher,
  token: string,
  nowMs: number,
): WaitlistClaim | null {
  const envelope = decodeEnvelope(token);
  if (envelope === null) return null;
  const opened = cipher.openWaitlistClaim(envelope);
  const claim = opened.ok ? parseClaim(opened.value) : null;
  return claim !== null &&
    nowMs - claim.submittedAtMs < WAITLIST_LIMITS.linkLifetimeMs
    ? claim
    : null;
}
