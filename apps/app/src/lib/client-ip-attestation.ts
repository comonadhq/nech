import { createHmac } from "node:crypto";
import { isIP } from "node:net";

export const INTERNAL_CLIENT_IP_HEADER = "x-nech-client-ip";
export const INTERNAL_CLIENT_IP_SIG_HEADER = "x-nech-client-ip-sig";
const MIN_INTERNAL_CLIENT_IP_SECRET_LENGTH = 32;

function parseIpCandidate(raw: string | null): string | undefined {
  if (raw === null) return undefined;
  const hop = raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .at(-1);
  if (hop === undefined) return undefined;
  const unbracketed =
    hop.startsWith("[") && hop.endsWith("]") ? hop.slice(1, -1) : hop;
  const zoneIndex = unbracketed.indexOf("%");
  const candidate =
    zoneIndex === -1 ? unbracketed : unbracketed.slice(0, zoneIndex);
  return isIP(candidate) !== 0 ? candidate : undefined;
}

export function extractOriginalClientIp(headers: Headers): string | undefined {
  return (
    parseIpCandidate(headers.get("x-vercel-forwarded-for")) ??
    parseIpCandidate(headers.get("x-real-ip")) ??
    parseIpCandidate(headers.get("x-forwarded-for"))
  );
}

export function buildClientIpAttestationHeaders(
  clientIp: string | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env,
  nowMs: number = Date.now(),
): Readonly<Record<string, string>> {
  const secret = env.NECH_INTERNAL_CLIENT_IP_SECRET?.trim() ?? "";
  if (secret.length < MIN_INTERNAL_CLIENT_IP_SECRET_LENGTH) {
    return {};
  }
  const normalizedIp =
    clientIp !== undefined ? parseIpCandidate(clientIp) : undefined;
  if (normalizedIp === undefined) {
    return {};
  }
  const tsSec = Math.floor(nowMs / 1000);
  const mac = createHmac("sha256", secret)
    .update(`nech-client-ip:v1:${tsSec}:${normalizedIp}`, "utf8")
    .digest("base64url");
  return {
    [INTERNAL_CLIENT_IP_HEADER]: normalizedIp,
    [INTERNAL_CLIENT_IP_SIG_HEADER]: `v1.${tsSec}.${mac}`,
  };
}
