import { readApiError, readJsonSafe } from "../lib/shared";
import { fetchWorkspaceApi } from "../lib/workspace-fetch";
import {
  parseListThreadMessagesResponse,
  type WebListThreadMessagesResponse,
} from "../lib/workspace-shell-model";

type ThreadPageFetchResult =
  | { readonly ok: true; readonly data: WebListThreadMessagesResponse }
  | { readonly ok: false; readonly error: string };

export async function fetchThreadPage(params: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly threadRootMessageId: string;
  readonly afterSequence?: string | undefined;
  readonly signal: AbortSignal;
}): Promise<ThreadPageFetchResult> {
  const url = new URL(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages/thread`,
    window.location.origin,
  );
  url.searchParams.set("conversationId", params.conversationId);
  url.searchParams.set("threadRootMessageId", params.threadRootMessageId);
  url.searchParams.set("limit", "100");
  if (params.afterSequence !== undefined) {
    url.searchParams.set("afterSequence", params.afterSequence);
  }

  let response: Response;
  try {
    response = await fetchWorkspaceApi(url.toString(), {
      method: "GET",
      cache: "no-store",
      headers: { accept: "application/json" },
      signal: params.signal,
    });
  } catch (err: unknown) {
    if (
      params.signal.aborted ||
      (err instanceof DOMException && err.name === "AbortError")
    ) {
      throw err;
    }
    return {
      ok: false,
      error:
        params.afterSequence !== undefined
          ? "Network error while loading more replies."
          : "Network error while loading thread.",
    };
  }

  if (params.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (response.status === 401) {
    window.location.assign("/login");
    return { ok: false, error: "Session expired." };
  }
  const payload = await readJsonSafe(response);
  if (params.signal.aborted) {
    throw new DOMException("Aborted", "AbortError");
  }
  if (!response.ok) {
    return {
      ok: false,
      error: readApiError(
        payload,
        params.afterSequence !== undefined
          ? "Unable to load more replies."
          : "Unable to load thread.",
      ),
    };
  }
  const parsed = parseListThreadMessagesResponse(payload);
  if (
    parsed === undefined ||
    parsed.root.conversationId !== params.conversationId ||
    parsed.root.id !== params.threadRootMessageId
  ) {
    return { ok: false, error: "Received an invalid thread response." };
  }
  return { ok: true, data: parsed };
}
