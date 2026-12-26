import type {
  ApiErrorDto,
  ExtractMemoriesResponseDto,
  GetMemoryResponseDto,
  MemoryRecordDto,
  MemoryVersionViewDto,
  MemoryWriteResponseDto,
} from "@nech/contracts";
import * as model from "../../lib/m5-client-model";
import { readApiError, readApiErrorDto, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export class MemoryHttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "MemoryHttpError";
    this.status = status;
  }
}

export interface MemoryListPage {
  readonly records: readonly MemoryRecordDto[];
  readonly nextCursor: string | null;
}

export interface MemoryVersionsPage {
  readonly versions: readonly MemoryVersionViewDto[];
  readonly nextBeforeVersion: number | null;
}

export type MemoryWriteOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
      readonly failure: ApiErrorDto | null;
    };

export async function fetchMemoriesPage(params: {
  readonly workspaceSlug: string;
  readonly filterKey: string;
  readonly isSearch: boolean;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MemoryListPage> {
  const base = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/memories${params.isSearch ? "/search" : ""}`;
  const cursorPart =
    params.cursor !== undefined && params.cursor !== ""
      ? `&cursor=${encodeURIComponent(params.cursor)}`
      : "";
  const path = `${base}?${params.filterKey}&limit=25${cursorPart}`;
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new MemoryHttpError(0, "Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new MemoryHttpError(401, "Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new MemoryHttpError(
      res.status,
      res.status === 404
        ? "This item is no longer available."
        : readApiError(raw, "Unable to load this view."),
    );
  }
  if (params.isSearch) {
    const page = model.parseMemorySearchResponse(raw);
    if (page === undefined) {
      throw new MemoryHttpError(503, "Invalid workspace response.");
    }
    return {
      records: page.hits.map((hit) => hit.record),
      nextCursor: page.nextCursor,
    };
  }
  const page = model.parseListMemoriesResponse(raw);
  if (page === undefined) {
    throw new MemoryHttpError(503, "Invalid workspace response.");
  }
  return { records: page.records, nextCursor: page.nextCursor };
}

export async function fetchMemoryDetail(params: {
  readonly workspaceSlug: string;
  readonly memoryId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetMemoryResponseDto> {
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/memories/${encodeURIComponent(params.memoryId)}?includeFact=true`;
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new MemoryHttpError(0, "Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new MemoryHttpError(401, "Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new MemoryHttpError(
      res.status,
      res.status === 404
        ? "This memory is no longer available."
        : readApiError(raw, "Unable to load this view."),
    );
  }
  const parsed = model.parseGetMemoryResponse(raw);
  if (parsed === undefined) {
    throw new MemoryHttpError(503, "Invalid workspace response.");
  }
  return parsed;
}

export async function fetchMemoryVersionsPage(params: {
  readonly workspaceSlug: string;
  readonly memoryId: string;
  readonly beforeVersion?: number | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<MemoryVersionsPage> {
  const cursorPart =
    params.beforeVersion !== undefined
      ? `&beforeVersion=${encodeURIComponent(String(params.beforeVersion))}`
      : "";
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/memories/${encodeURIComponent(params.memoryId)}/versions?limit=10${cursorPart}`;
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      ...(params.signal !== undefined ? { signal: params.signal } : {}),
    });
  } catch (err: unknown) {
    if (err instanceof DOMException && err.name === "AbortError") throw err;
    throw new MemoryHttpError(0, "Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new MemoryHttpError(401, "Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new MemoryHttpError(
      res.status,
      res.status === 404
        ? "This item is no longer available."
        : readApiError(raw, "Unable to load this view."),
    );
  }
  const parsed = model.parseListMemoryVersionsResponse(raw);
  if (parsed === undefined) {
    throw new MemoryHttpError(503, "Invalid workspace response.");
  }
  return {
    versions: parsed.versions,
    nextBeforeVersion: parsed.nextBeforeVersion,
  };
}

async function postMemoryWrite<T>(
  path: string,
  body: Readonly<Record<string, unknown>>,
  parse: (raw: unknown) => T | undefined,
): Promise<MemoryWriteOutcome<T>> {
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(body),
    });
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error. Check your connection and try again.",
      failure: null,
    };
  }
  const raw = await readJsonSafe(res);
  if (res.status === 401) {
    window.location.assign("/login");
    return {
      ok: false,
      status: 401,
      message: "Session expired.",
      failure: null,
    };
  }
  if (!res.ok) {
    const failure = readApiErrorDto(raw);
    return {
      ok: false,
      status: res.status,
      message: failure?.message ?? "Unable to save changes.",
      failure,
    };
  }
  const parsed = parse(raw);
  if (parsed === undefined) {
    return {
      ok: false,
      status: null,
      message: "Invalid workspace receipt.",
      failure: null,
    };
  }
  return { ok: true, data: parsed };
}

export async function submitMemoryCreate(params: {
  readonly workspaceSlug: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
}): Promise<MemoryWriteOutcome<MemoryWriteResponseDto>> {
  return postMemoryWrite(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/memories`,
    { ...params.payload, idempotencyKey: params.idempotencyKey },
    model.parseMemoryWriteResponse,
  );
}

export async function submitMemoryAction(params: {
  readonly workspaceSlug: string;
  readonly memoryId: string;
  readonly fields: model.MemoryActionFields;
  readonly idempotencyKey: string;
}): Promise<MemoryWriteOutcome<MemoryWriteResponseDto>> {
  return postMemoryWrite(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/memories/${encodeURIComponent(params.memoryId)}`,
    { ...params.fields, idempotencyKey: params.idempotencyKey },
    model.parseMemoryWriteResponse,
  );
}

export async function submitMemoryExtract(params: {
  readonly workspaceSlug: string;
  readonly payload: Readonly<Record<string, unknown>>;
  readonly idempotencyKey: string;
}): Promise<MemoryWriteOutcome<ExtractMemoriesResponseDto>> {
  return postMemoryWrite(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/memories/extract`,
    { ...params.payload, idempotencyKey: params.idempotencyKey },
    model.parseExtractMemoriesResponse,
  );
}
