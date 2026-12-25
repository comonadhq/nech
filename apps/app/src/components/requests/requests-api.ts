import type {
  GetRequestStatusResponseDto,
  ListRequestsResponseDto,
  RequestSummaryDto,
} from "@nech/contracts";
import {
  parseCreateRequestResponse,
  parseGetRequestStatusResponse,
  parseListRequestsResponse,
} from "../../lib/m4-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { RequestListFilter } from "./requests-model";

export async function fetchRequestsList(params: {
  readonly workspaceSlug: string;
  readonly lockedId?: string | undefined;
  readonly filter: RequestListFilter;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<ListRequestsResponseDto> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/requests`,
    window.location.origin,
  );
  url.searchParams.set("role", params.filter.role);
  if (params.lockedId) {
    url.searchParams.set("conversationId", params.lockedId);
  }
  if (params.filter.match) {
    url.searchParams.set("matchCapabilities", "true");
  }
  if (params.filter.status !== "all") {
    url.searchParams.set("status", params.filter.status);
  }
  if (params.cursor !== undefined) {
    url.searchParams.set("cursor", params.cursor);
  }
  let res: Response;
  try {
    res = await fetchWorkspaceApi(url.toString(), {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Network error while loading requests.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load requests."));
  }
  const parsed = parseListRequestsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Received an invalid requests list payload.");
  }
  return parsed;
}

export async function fetchRequestDetail(params: {
  readonly workspaceSlug: string;
  readonly requestId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetRequestStatusResponseDto> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/requests/${encodeURIComponent(params.requestId)}`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        ...(params.signal !== undefined ? { signal: params.signal } : {}),
      },
    );
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Network error while loading request details.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load request details."));
  }
  const parsed = parseGetRequestStatusResponse(raw);
  if (parsed === undefined) {
    throw new Error("Received an invalid request detail payload.");
  }
  return parsed;
}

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
