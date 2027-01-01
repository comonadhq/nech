import type { RequestSummaryDto } from "@nech/contracts";
import { parseCreateRequestResponse } from "../../lib/m4-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export async function submitRequestCreate(params: {
  readonly workspaceSlug: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
}): Promise<
  | { readonly ok: true; readonly request: RequestSummaryDto }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
    }
> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/requests`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          ...params.payload,
          idempotencyKey: params.idempotencyKey,
        }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error while creating request.",
    };
  }
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, message: "Session expired." };
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      message: readApiError(raw, "Unable to create request."),
    };
  }
  const parsed = parseCreateRequestResponse(raw);
  if (parsed === undefined) {
    return {
      ok: false,
      status: null,
      message: "Received an invalid create request response.",
    };
  }
  return { ok: true, request: parsed.request };
}

export async function submitRequestTransition(params: {
  readonly workspaceSlug: string;
  readonly requestId: string;
  readonly action: string;
  readonly idempotencyKey: string;
  readonly leaseToken?: number | undefined;
  readonly extra: Readonly<Record<string, unknown>>;
}): Promise<
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly raw: unknown;
    }
> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/requests/${encodeURIComponent(params.requestId)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          action: params.action,
          ...(params.action === "renew_lease"
            ? {}
            : { idempotencyKey: params.idempotencyKey }),
          ...(params.leaseToken !== undefined
            ? { leaseToken: params.leaseToken }
            : {}),
          ...params.extra,
        }),
      },
    );
  } catch {
    return { ok: false, status: null, raw: undefined };
  }
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, raw: undefined };
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    return { ok: false, status: res.status, raw };
  }
  return { ok: true };
}
