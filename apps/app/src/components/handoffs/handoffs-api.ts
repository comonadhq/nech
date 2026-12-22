import type {
  ArtefactListItemDto,
  ExportHandoffResponseDto,
  GetHandoffResponseDto,
  HandoffSummaryDto,
  ListHandoffsResponseDto,
  MemoryRecordDto,
  RequestSummaryDto,
} from "@nech/contracts";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import {
  parseCreateHandoffResponse,
  parseExportHandoffResponse,
  parseGetHandoffResponse,
  parseListArtefactsResponse,
  parseListHandoffsResponse,
  parseListRequestsResponse,
} from "../../lib/m4-client-model";
import { parseGetMemoryResponse } from "../../lib/m5-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { workspaceRead } from "../workspace-chrome";
import type { HandoffListFilter } from "./handoffs-model";

export async function fetchHandoffsList(params: {
  readonly workspaceSlug: string;
  readonly filter: HandoffListFilter;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<ListHandoffsResponseDto> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/handoffs`,
    window.location.origin,
  );
  url.searchParams.set("role", params.filter.role);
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
    throw new Error("Network error while loading handoffs.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load handoffs."));
  }
  const parsed = parseListHandoffsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Received an invalid handoffs list payload.");
  }
  return parsed;
}

export async function fetchHandoffDetail(params: {
  readonly workspaceSlug: string;
  readonly handoffId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetHandoffResponseDto> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/handoffs/${encodeURIComponent(params.handoffId)}`,
      {
        method: "GET",
        cache: "no-store",
        headers: { accept: "application/json" },
        ...(params.signal !== undefined ? { signal: params.signal } : {}),
      },
    );
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new Error("Network error while loading handoff details.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load handoff details."));
  }
  const parsed = parseGetHandoffResponse(raw);
  if (parsed === undefined) {
    throw new Error("Received an invalid handoff detail payload.");
  }
  return parsed;
}

export async function fetchPickerArtefacts(
  workspaceSlug: string,
  signal?: AbortSignal,
): Promise<readonly ArtefactListItemDto[]> {
  const res = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts?limit=100`,
    {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    },
  );
  if (!res.ok) throw new Error("Unable to refresh artefacts.");
  const parsed = parseListArtefactsResponse(await readJsonSafe(res));
  if (parsed === undefined) throw new Error("Invalid artefacts payload.");
  return parsed.artefacts;
}

export async function fetchPickerRequests(
  workspaceSlug: string,
  signal?: AbortSignal,
): Promise<readonly RequestSummaryDto[]> {
  const res = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/requests?role=any&limit=100`,
    {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(signal !== undefined ? { signal } : {}),
    },
  );
  if (!res.ok) throw new Error("Unable to refresh requests.");
  const parsed = parseListRequestsResponse(await readJsonSafe(res));
  if (parsed === undefined) throw new Error("Invalid requests payload.");
  return parsed.requests;
}

export async function submitHandoffCreate(params: {
  readonly workspaceSlug: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
}): Promise<
  | { readonly ok: true; readonly handoff: HandoffSummaryDto }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly raw: unknown;
      readonly message: string;
    }
> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/handoffs`,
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
      raw: undefined,
      message: "Network error while creating handoff.",
    };
  }
  if (res.status === 401) {
    window.location.assign("/login");
    return {
      ok: false,
      status: 401,
      raw: undefined,
      message: "Session expired.",
    };
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      raw,
      message: readApiError(raw, "Unable to create handoff."),
    };
  }
  const parsed = parseCreateHandoffResponse(raw);
  if (parsed === undefined) {
    return {
      ok: false,
      status: null,
      raw,
      message: "Received an invalid create handoff response.",
    };
  }
  return { ok: true, handoff: parsed.handoff };
}

export async function submitHandoffTransition(params: {
  readonly workspaceSlug: string;
  readonly handoffId: string;
  readonly action: string;
  readonly idempotencyKey: string;
  readonly extra: Readonly<Record<string, unknown>>;
}): Promise<
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
    }
> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/handoffs/${encodeURIComponent(params.handoffId)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          action: params.action,
          idempotencyKey: params.idempotencyKey,
          ...params.extra,
        }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error while updating handoff.",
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
      message: readApiError(raw, `Unable to execute ${params.action}.`),
    };
  }
  return { ok: true };
}

export async function submitHandoffExport(params: {
  readonly workspaceSlug: string;
  readonly handoffId: string;
  readonly idempotencyKey: string;
}): Promise<
  | { readonly ok: true; readonly data: ExportHandoffResponseDto }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
    }
> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/handoffs/${encodeURIComponent(params.handoffId)}/export`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({ idempotencyKey: params.idempotencyKey }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error while requesting ZIP export.",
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
      message: readApiError(raw, "Unable to request ZIP export."),
    };
  }
  const parsed = parseExportHandoffResponse(raw);
  if (parsed === undefined) {
    return {
      ok: false,
      status: null,
      message: "Received an invalid export response.",
    };
  }
  return { ok: true, data: parsed };
}

export async function loadActiveMemoryPins(params: {
  readonly base: string;
  readonly pins: readonly MemoryRecordDto[];
  readonly signal: AbortSignal;
}): Promise<readonly MemoryRecordDto[]> {
  const results = await Promise.all(
    params.pins.map((pin) =>
      workspaceRead(
        `${params.base}/${pin.id}`,
        parseGetMemoryResponse,
        params.signal,
      ),
    ),
  );
  return results.flatMap((result) =>
    result.ok && result.data.record.status === "active"
      ? [result.data.record]
      : [],
  );
}
