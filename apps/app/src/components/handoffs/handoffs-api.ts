import type {
  ExportHandoffResponseDto,
  HandoffSummaryDto,
} from "@nech/contracts";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import {
  parseCreateHandoffResponse,
  parseExportHandoffResponse,
} from "../../lib/m4-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";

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
