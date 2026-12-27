import { resolvePendingOAuthSigningSecret } from "../../../lib/oauth-cookie";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  let api = false;
  try {
    const response = await fetch(new URL("/health", process.env.NECH_API_URL), {
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(1000),
    });
    api = response.status === 200;
    await response.body?.cancel();
  } catch {
    api = false;
  }
  const typedText = resolvePendingOAuthSigningSecret() !== undefined;
  return Response.json(
    { ok: api, checks: { api, typedText } },
    { status: api ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
