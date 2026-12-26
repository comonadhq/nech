import { readApiError, readJsonSafe } from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";

export type ConversationPanelWriteResult =
  { readonly ok: true } | { readonly ok: false; readonly message: string };

async function runPanelRequest(
  url: string,
  init: RequestInit,
  fallbackError: string,
  networkError: string,
): Promise<ConversationPanelWriteResult> {
  let response: Response;
  try {
    response = await fetchWorkspaceApi(url, init);
  } catch {
    return { ok: false, message: networkError };
  }
  const payload = await readJsonSafe(response);
  if (response.status === 401) {
    window.location.assign("/login");
    return { ok: false, message: "Session expired." };
  }
  if (!response.ok) {
    return { ok: false, message: readApiError(payload, fallbackError) };
  }
  return { ok: true };
}

export function submitAddConversationMember(params: {
  readonly workspaceSlug: string;
  readonly isChannel: boolean;
  readonly conversationId: string;
  readonly participantId: string;
}): Promise<ConversationPanelWriteResult> {
  const endpoint = params.isChannel
    ? `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/channels/members`
    : `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/direct-messages/members`;
  return runPanelRequest(
    endpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        conversationId: params.conversationId,
        participantId: params.participantId,
      }),
    },
    "Unable to add member.",
    "Network error while adding member.",
  );
}

export function submitUpdateChannelMemberRole(params: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly participantId: string;
  readonly role: "owner" | "member";
}): Promise<ConversationPanelWriteResult> {
  return runPanelRequest(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/channels/members`,
    {
      method: "PATCH",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        conversationId: params.conversationId,
        participantId: params.participantId,
        role: params.role,
      }),
    },
    "Unable to update member role.",
    "Network error while updating role.",
  );
}

export function submitRemoveChannelMember(params: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly participantId: string;
}): Promise<ConversationPanelWriteResult> {
  return runPanelRequest(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/channels/members?conversationId=${encodeURIComponent(params.conversationId)}&participantId=${encodeURIComponent(params.participantId)}`,
    {
      method: "DELETE",
      headers: { accept: "application/json" },
    },
    "Unable to remove member.",
    "Network error while removing member.",
  );
}

export function submitLeaveConversation(params: {
  readonly workspaceSlug: string;
  readonly isChannel: boolean;
  readonly conversationId: string;
}): Promise<ConversationPanelWriteResult> {
  const endpoint = params.isChannel
    ? `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/channels/leave`
    : `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/direct-messages/leave`;
  return runPanelRequest(
    endpoint,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({ conversationId: params.conversationId }),
    },
    "Unable to leave conversation.",
    "Network error while leaving conversation.",
  );
}

const PUBLISH_TIMEOUT_MS = 30_000;

export function submitPublishChannelInstructions(params: {
  readonly workspaceSlug: string;
  readonly conversationId: string;
  readonly body: string;
}): Promise<ConversationPanelWriteResult> {
  return runPanelRequest(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/channels/instructions`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        conversationId: params.conversationId,
        body: params.body,
      }),
      signal: AbortSignal.timeout(PUBLISH_TIMEOUT_MS),
    },
    "Unable to publish channel instructions.",
    "Nech does not know if your text is published. Check your connection and try again.",
  );
}
