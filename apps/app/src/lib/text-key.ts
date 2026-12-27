import { hkdfSync } from "node:crypto";
import { resolvePendingOAuthSigningSecret } from "./oauth-cookie";
import { isRecord } from "./shared";

const KEY_LABEL = "nech:typed-text:key:v1";
const KEY_BYTES = 32;

function readSessionId(accessToken: string): string | null {
  const [, body = ""] = accessToken.split(".");
  try {
    const claims: unknown = JSON.parse(
      Buffer.from(body, "base64url").toString("utf8"),
    );
    return isRecord(claims) &&
      typeof claims.session_id === "string" &&
      claims.session_id !== ""
      ? claims.session_id
      : null;
  } catch {
    return null;
  }
}

export function makeTextKey(
  {
    accessToken,
    userId,
  }: { readonly accessToken: string; readonly userId: string },
  secret: Buffer | undefined = resolvePendingOAuthSigningSecret(),
): string | null {
  const sessionId = readSessionId(accessToken);
  if (secret === undefined || sessionId === null) return null;
  return Buffer.from(
    hkdfSync("sha256", secret, sessionId, `${KEY_LABEL}:${userId}`, KEY_BYTES),
  ).toString("base64url");
}
