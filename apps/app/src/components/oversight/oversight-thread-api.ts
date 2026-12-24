import {
  parseOversightListThreadResponse,
  type WebOversightListThreadResponse,
} from "../../lib/oversight-model";
import { readApiError, readApiErrorDto, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export class OversightThreadFetchError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function isOversightThreadAccessLoss(
  status: number,
  payload: unknown,
): boolean {
  if (status !== 404) return false;
  return readApiErrorDto(payload)?.code !== "MESSAGE_UNAVAILABLE";
}

export async function fetchOversightThreadPage({
  workspaceSlug,
  conversationId,
  threadRootMessageId,
  afterSequence,
  signal,
  onAccessLost,
}: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly threadRootMessageId: string;
  readonly afterSequence?: string | undefined;
  readonly signal: AbortSignal;
  readonly onAccessLost: () => void;
}): Promise<WebOversightListThreadResponse> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(workspaceSlug)}/oversight/conversations/${encodeURIComponent(conversationId)}/threads/${encodeURIComponent(threadRootMessageId)}`,
    window.location.origin,
  );
  url.searchParams.set("limit", "100");
  if (afterSequence !== undefined) {
    url.searchParams.set("afterSequence", afterSequence);
  }
  const response = await fetchWorkspaceApi(url.toString(), {
    cache: "no-store",
    headers: { accept: "application/json" },
    signal,
  });
  if (response.status === 401) {
    window.location.assign("/login");
    throw new OversightThreadFetchError(401, "Session expired.");
  }
  const raw = await readJsonSafe(response);
  if (!response.ok) {
    if (isOversightThreadAccessLoss(response.status, raw)) onAccessLost();
    throw new OversightThreadFetchError(
      response.status,
      readApiError(raw, "Unable to load thread."),
    );
  }
  const parsed = parseOversightListThreadResponse(raw);
  if (parsed === undefined) {
    throw new OversightThreadFetchError(
      503,
      "Invalid oversight thread response.",
    );
  }
  return parsed;
}
