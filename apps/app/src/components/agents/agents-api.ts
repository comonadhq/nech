import type {
  GetParticipantResponseDto,
  GetSelfProfileResponseDto,
  ParticipantProfileDto,
} from "@nech/contracts";
import * as model from "../../lib/m5-client-model";
import { readApiError, readApiErrorDto, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type {
  AgentDirectoryTab,
  AgentProfilePatchPayload,
} from "./agents-model";

export interface AgentsDirectoryPage {
  readonly rows: readonly ParticipantProfileDto[];
  readonly nextCursor: string | null;
}

export type AgentWriteOutcome<T> =
  | { readonly ok: true; readonly data: T }
  | {
      readonly ok: false;
      readonly status: number | null;
      readonly message: string;
    };

export async function fetchAgentsDirectoryPage(params: {
  readonly workspaceSlug: string;
  readonly tab: AgentDirectoryTab;
  readonly kinds: readonly string[];
  readonly filters: readonly string[];
  readonly queryText: string;
  readonly cursor?: string | undefined;
  readonly signal?: AbortSignal | undefined;
}): Promise<AgentsDirectoryPage> {
  const query = new URLSearchParams({
    kinds: params.kinds.join(","),
    limit: "25",
  });
  if (params.filters.length > 0) {
    query.set(
      params.tab === "sources" ? "domains" : "capabilities",
      params.filters.join(","),
    );
  }
  const trimmed = params.queryText.trim();
  if (trimmed !== "" && params.tab === "agents") {
    query.set("query", trimmed);
  }
  if (params.cursor !== undefined && params.cursor !== "") {
    query.set("cursor", params.cursor);
  }
  const suffix = params.tab === "sources" ? "/knowledge-sources" : "";
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/participants${suffix}?${query.toString()}`;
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
    throw new Error("Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? "This item is no longer available."
        : readApiError(raw, "Unable to load this view."),
    );
  }
  if (params.tab === "sources") {
    const parsed = model.parseFindKnowledgeSourcesResponse(raw);
    if (parsed === undefined) {
      throw new Error("Invalid workspace response.");
    }
    return { rows: parsed.sources, nextCursor: parsed.nextCursor };
  }
  const parsed = model.parseFindAgentsResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid workspace response.");
  }
  return { rows: parsed.agents, nextCursor: parsed.nextCursor };
}

export async function fetchParticipantDetail(params: {
  readonly workspaceSlug: string;
  readonly participantId: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetParticipantResponseDto> {
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/participants/${encodeURIComponent(params.participantId)}`;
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
    throw new Error("Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(
      res.status === 404
        ? "This item is no longer available."
        : readApiError(raw, "Unable to load this view."),
    );
  }
  const parsed = model.parseGetParticipantResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid workspace response.");
  }
  return parsed;
}

export async function fetchSelfProfile(params: {
  readonly workspaceSlug: string;
  readonly signal?: AbortSignal | undefined;
}): Promise<GetSelfProfileResponseDto> {
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/participants/me`;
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
    throw new Error("Network error while loading workspace data.");
  }
  if (res.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const raw = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(readApiError(raw, "Unable to load this view."));
  }
  const parsed = model.parseGetSelfProfileResponse(raw);
  if (parsed === undefined) {
    throw new Error("Invalid workspace response.");
  }
  return parsed;
}

export async function submitProfilePatch(params: {
  readonly workspaceSlug: string;
  readonly self: boolean;
  readonly participantId: string;
  readonly patch: AgentProfilePatchPayload;
}): Promise<AgentWriteOutcome<GetParticipantResponseDto>> {
  const target = params.self ? "me" : encodeURIComponent(params.participantId);
  const path = `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/participants/${target}`;
  let res: Response;
  try {
    res = await fetchWorkspaceApi(path, {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(params.patch),
    });
  } catch {
    return {
      ok: false,
      status: null,
      message: "Network error. Check your connection and try again.",
    };
  }
  const raw = await readJsonSafe(res);
  if (res.status === 401) {
    window.location.assign("/login");
    return { ok: false, status: 401, message: "Session expired." };
  }
  if (!res.ok) {
    if (res.status === 409) {
      return {
        ok: false,
        status: 409,
        message: "This profile changed. Reload the profile before saving.",
      };
    }
    const failure = readApiErrorDto(raw);
    return {
      ok: false,
      status: res.status,
      message: failure?.message ?? "Unable to save changes.",
    };
  }
  const parsed = model.parseGetParticipantResponse(raw);
  if (parsed === undefined) {
    return { ok: false, status: null, message: "Invalid workspace receipt." };
  }
  return { ok: true, data: parsed };
}
