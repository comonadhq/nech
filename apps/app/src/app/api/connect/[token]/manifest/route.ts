import {
  connectLimiterOptions,
  createConnectManifestReader,
  getConnectManifest,
  relayConnectResult,
} from "../../../../../lib/api-client";
import {
  clientKeyOf,
  CONNECT_PLACEHOLDER,
  CONNECT_TOKEN_HEADER,
  createClientLimiter,
} from "../../../../../lib/connect-route";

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
  const result = await readManifest(
    segment,
    clientKeyOf(request.headers),
    request.signal,
  );
  return relayConnectResult(result, {
    manifest: true,
    head: request.method === "HEAD",
  });
}
export const HEAD = GET;
