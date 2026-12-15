import type { NextRequest } from "next/server";
import {
  connectLimiterOptions,
  connectRateLimited,
  redeemConnectInvitation,
  relayConnectResult,
} from "../../../../../lib/api-client";
import {
  clientKeyOf,
  CONNECT_RESPONSE_HEADERS,
  CONNECT_TOKEN_PATTERN,
  createClientLimiter,
  INVITATION_UNAVAILABLE,
} from "../../../../../lib/connect-route";
import { jsonError, requireSameOrigin } from "../../../../../lib/route-helpers";
import { isRecord } from "../../../../../lib/shared";

const limiter = createClientLimiter({
  ...connectLimiterOptions,
  maxRequests: 5,
});
const maxBytes = 16384;

async function readRedemption(request: Request) {
  const tooLarge = () =>
    jsonError(
      413,
      "PAYLOAD_TOO_LARGE",
      "request exceeds 16 KiB",
      CONNECT_RESPONSE_HEADERS,
    );
  const malformed = () =>
    jsonError(
      400,
      "INVALID_INPUT",
      "expected a JSON object",
      CONNECT_RESPONSE_HEADERS,
    );
  if (Number(request.headers.get("content-length")) > maxBytes)
    return tooLarge();
  if (request.body === null) return malformed();
  const reader = request.body.getReader();
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.byteLength > maxBytes) {
        void reader.cancel();
        return tooLarge();
      }
      bytes.set(chunk.value, size);
      size += chunk.value.byteLength;
    }
    const body: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(0, size)),
    );
    return isRecord(body) ? body : malformed();
  } catch {
    return malformed();
  } finally {
    reader.releaseLock();
  }
}

export async function POST(
  request: NextRequest,
  context: { readonly params: Promise<{ readonly token: string }> },
) {
  const denied = requireSameOrigin(request, CONNECT_RESPONSE_HEADERS);
  if (denied !== null) return denied;
  const { token } = await context.params;
  if (!CONNECT_TOKEN_PATTERN.test(token))
    return Response.json(INVITATION_UNAVAILABLE, {
      status: 404,
      headers: CONNECT_RESPONSE_HEADERS,
    });
  const retry = limiter(clientKeyOf(request.headers));
  if (retry > 0) return relayConnectResult(connectRateLimited(retry));
  const body = await readRedemption(request);
  if (body instanceof Response) return body;
  return relayConnectResult(
    await redeemConnectInvitation(token, body, request.signal),
  );
}
