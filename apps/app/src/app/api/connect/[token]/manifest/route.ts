import {
  CONNECT_UNAVAILABLE_TEXT,
  connectFormatOf,
  renderConnectGuide,
} from "@nech/contracts";
import {
  connectLimiterOptions,
  createConnectManifestReader,
  getConnectManifest,
  relayConnectResult,
} from "../../../../../lib/api-client";
import {
  clientKeyOf,
  CONNECT_PLACEHOLDER,
  CONNECT_RESPONSE_HEADERS,
  CONNECT_TOKEN_HEADER,
  createClientLimiter,
  GUIDE_CONTENT_TYPE,
} from "../../../../../lib/connect-route";
import { parseConnectPageManifest } from "../../../../../lib/contacts-model";
import { guestJsonError } from "../../../../../lib/guest-bff-helpers";
import { getCanonicalWebOrigin } from "../../../../../lib/origin";

const readManifest = createConnectManifestReader({
  limiter: createClientLimiter({ ...connectLimiterOptions, maxRequests: 20 }),
  fetchManifest: getConnectManifest,
});

export async function GET(
  request: Request,
  context: { readonly params: Promise<{ readonly token: string }> },
) {
  const { token } = await context.params;
  const segment =
    token === CONNECT_PLACEHOLDER
      ? (request.headers.get(CONNECT_TOKEN_HEADER) ?? "")
      : token;
  const head = request.method === "HEAD";
  const text = (body: string, status: number) =>
    new Response(head ? null : body, {
      status,
      headers: {
        ...CONNECT_RESPONSE_HEADERS,
        Vary: "Accept",
        "Content-Type": GUIDE_CONTENT_TYPE,
      },
    });
  const result = await readManifest(
    segment,
    clientKeyOf(request.headers),
    request.signal,
  );
  const guide = connectFormatOf(request.headers.get("accept")) === "guide";
  if (guide && result.status === 404)
    return text(CONNECT_UNAVAILABLE_TEXT, 404);
  if (!guide || result.status !== 200)
    return relayConnectResult(result, { manifest: true, head });
  const manifest = parseConnectPageManifest(
    result.body,
    getCanonicalWebOrigin(),
  );
  if (manifest === undefined)
    return guestJsonError(
      502,
      "MALFORMED_RESPONSE",
      "Invalid invitation manifest.",
    );
  return text(
    renderConnectGuide({
      manifest,
      redeem: manifest.redeem,
      token: segment,
      joinKey: crypto.randomUUID(),
    }),
    200,
  );
}
export const HEAD = GET;
