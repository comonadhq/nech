import type { NextRequest } from "next/server";
import {
  channelSync,
  type WorkspaceRouteContext,
} from "../../../../../lib/api-client";
import {
  isCreate,
  isUpdate,
  isCredential,
  isDeliveryQuery,
} from "../../../../../lib/channel-sync";
import { id, exact, optional } from "../../../../../lib/dto-guards";
import {
  jsonError,
  readJsonBody,
  relayApiResult,
  requireSameOrigin,
  requireUniqueQueryParams,
  resolveWorkspaceRouteContext,
} from "../../../../../lib/route-helpers";

const headers = {
  "Referrer-Policy": "no-referrer",
  "Cache-Control": "no-store",
};
const invalid = () =>
  jsonError(
    400,
    "INVALID_INPUT",
    "Check the channel and destination.",
    headers,
  );
type Params = { workspaceSlug: string; syncId?: string; deliveryId?: string };
type Route = { params: Promise<Params> };
const listQuery = exact<{ conversationId?: string }>({
  conversationId: optional(id),
});
const empty = exact({});
export function readSyncs(deliveries: boolean) {
  return async (request: NextRequest, route: Route) => {
    const denied = requireUniqueQueryParams(request, headers);
    if (denied) return denied;
    const { workspaceSlug } = await route.params;
    const ctx = await resolveWorkspaceRouteContext(
      workspaceSlug,
      request.signal,
      headers,
    );
    if (!ctx.ok) return ctx.response;
    const params = Object.fromEntries(request.nextUrl.searchParams);
    if (!deliveries)
      return listQuery(params)
        ? relayApiResult(
            await channelSync.list(ctx, params, request.signal),
            headers,
          )
        : invalid();
    const query = {
      ...params,
      ...(params.offset === undefined
        ? {}
        : {
            offset: /^\d+$/.test(params.offset) ? Number(params.offset) : NaN,
          }),
    };
    return isDeliveryQuery(query)
      ? relayApiResult(
          await channelSync.listDeliveries(ctx, query, request.signal),
          headers,
        )
      : invalid();
  };
}

type Operation =
  "create" | "update" | "setCredentials" | "approveDelivery" | "rejectDelivery";
function perform(
  op: Operation,
  ctx: WorkspaceRouteContext,
  { syncId, deliveryId }: Params,
  body: unknown,
  signal: AbortSignal,
) {
  switch (op) {
    case "create":
      return isCreate(body) ? channelSync.create(ctx, body, signal) : null;
    case "update":
      return id(syncId) && isUpdate(body) && Object.keys(body).length
        ? channelSync.update(ctx, { syncId, ...body }, signal)
        : null;
    case "setCredentials":
      return id(syncId) && isCredential(body)
        ? channelSync.setCredentials(ctx, { syncId, ...body }, signal)
        : null;
    case "approveDelivery":
    case "rejectDelivery":
      return id(deliveryId) && empty(body)
        ? channelSync[op](ctx, { deliveryId }, signal)
        : null;
    default: {
      const unhandled: never = op;
      return unhandled;
    }
  }
}
export function writeSync(op: Operation) {
  return async (request: NextRequest, route: Route) => {
    const denied = requireSameOrigin(request, headers);
    if (denied) return denied;
    if (request.nextUrl.search) return invalid();
    const parsed = await readJsonBody(request, headers);
    if (!parsed.ok) return parsed.response;
    const params = await route.params;
    const ctx = await resolveWorkspaceRouteContext(
      params.workspaceSlug,
      request.signal,
      headers,
    );
    if (!ctx.ok) return ctx.response;
    const result = await perform(op, ctx, params, parsed.body, request.signal);
    if (!result) return invalid();
    if (op === "setCredentials" && !result.ok)
      return jsonError(
        result.status,
        result.code,
        "Nech could not save this credential. Try again.",
        headers,
      );
    return relayApiResult(result, headers);
  };
}
