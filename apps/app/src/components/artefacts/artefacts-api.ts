import type {
  GetArtefactResponseDto,
  ListArtefactsResponseDto,
  PublishArtefactResponseDto,
} from "@nech/contracts";
import {
  parseGetArtefactResponse,
  parseListArtefactsResponse,
  parsePublishArtefactResponse,
} from "../../lib/m4-client-model";
import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type {
  ArtefactListFilter,
  UploadArtefactSubmission,
} from "./artefacts-model";

export async function fetchArtefactsList(params: {
  readonly workspaceSlug: string;
  readonly filter: ArtefactListFilter;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<ListArtefactsResponseDto> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/artefacts`,
    window.location.origin,
  );
  if (params.filter.conversationId !== "all") {
    url.searchParams.set("conversationId", params.filter.conversationId);
  }
  if (params.filter.includeRevoked) {
    url.searchParams.set("includeRevoked", "true");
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
    throw new Error("Network error while loading artefacts.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load artefacts."));
  }
  const parsed = parseListArtefactsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Received an invalid artefacts list payload.");
  }
  return parsed;
}

export async function fetchArtefactDetail(params: {
  readonly workspaceSlug: string;
  readonly artefactId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetArtefactResponseDto> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/artefacts/${encodeURIComponent(params.artefactId)}`,
    window.location.origin,
  );
  url.searchParams.set("includeContent", "true");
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
    throw new Error("Network error while loading artefact details.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load artefact details."));
  }
  const parsed = parseGetArtefactResponse(raw);
  if (parsed === undefined) {
    throw new Error("Received an invalid artefact detail payload.");
  }
  return parsed;
}

export async function submitArtefactUpload(params: {
  readonly workspaceSlug: string;
  readonly input: UploadArtefactSubmission;
  readonly idempotencyKey: string;
}): Promise<
  | { readonly ok: true; readonly data: PublishArtefactResponseDto }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
    }
> {
  const formData = new FormData();
  formData.append("file", params.input.file);
  formData.append("conversationId", params.input.conversationId);
  formData.append("idempotencyKey", params.idempotencyKey);
  if (params.input.title.trim() !== "") {
    formData.append("title", params.input.title.trim());
  }
  if (params.input.description.trim() !== "") {
    formData.append("description", params.input.description.trim());
  }
  let res: Response;
  try {
    res = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/artefacts`,
      {
        method: "POST",
        headers: { accept: "application/json" },
        body: formData,
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error while uploading artefact.",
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
      message: readApiError(raw, "Unable to upload artefact."),
    };
  }
  const parsed = parsePublishArtefactResponse(raw);
  if (parsed === undefined) {
    return {
      ok: false,
      status: null,
      message: "Received an invalid upload response.",
    };
  }
  return { ok: true, data: parsed };
}

export async function submitArtefactRevoke(params: {
  readonly workspaceSlug: string;
  readonly artefactId: string;
  readonly action: "revoke" | "admin_revoke";
  readonly versionNumber?: number | undefined;
  readonly reason: string;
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
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/artefacts/${encodeURIComponent(params.artefactId)}`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify({
          action: params.action,
          ...(params.versionNumber !== undefined
            ? { versionNumber: params.versionNumber }
            : {}),
          ...(params.reason.trim() !== ""
            ? { reason: params.reason.trim() }
            : {}),
        }),
      },
    );
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error while revoking artefact.",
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
      message: readApiError(raw, "Unable to revoke artefact."),
    };
  }
  return { ok: true };
}
