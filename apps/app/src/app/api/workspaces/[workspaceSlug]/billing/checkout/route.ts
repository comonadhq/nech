import type { NextRequest } from "next/server";
import { createBillingCheckout } from "../../../../../../lib/api-client";
import { getCanonicalWebOrigin } from "../../../../../../lib/origin";
import {
  parseCheckoutInput,
  isAllowedBillingRedirect,
} from "../../../../../../lib/billing-model";
import {
  resolveWorkspaceAdminRouteContext,
  requireUniqueQueryParams,
  requireSameOrigin,
  readJsonBody,
  jsonError,
  relayApiResult,
} from "../../../../../../lib/route-helpers";
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ workspaceSlug: string }> },
) {
  const headers = { "Referrer-Policy": "no-referrer" };
  const denied =
    requireSameOrigin(request, headers) ??
    requireUniqueQueryParams(request, headers);
  if (denied) return denied;
  const ctx = await resolveWorkspaceAdminRouteContext(
    (await params).workspaceSlug,
    request.signal,
    headers,
  );
  if (!ctx.ok) return ctx.response;
  const parsed = await readJsonBody(request, headers);
  if (!parsed.ok) return parsed.response;
  const input = parseCheckoutInput(parsed.body);
  if (!input)
    return jsonError(
      400,
      "INVALID_INPUT",
      "Invalid CreateBillingCheckout input",
      headers,
    );
  const result = await createBillingCheckout({
    ctx,
    input,
    signal: request.signal,
  });
  if (
    result.ok &&
    !isAllowedBillingRedirect(result.data.url, getCanonicalWebOrigin())
  )
    return jsonError(
      503,
      "STORAGE_UNAVAILABLE",
      "Invalid billing destination",
      headers,
    );
  return relayApiResult(result, headers);
}
