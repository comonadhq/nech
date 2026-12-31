"use client";

import type { ClientMessageBlockDto } from "@nech/contracts";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { parseRedaction } from "../../lib/compliance-model";
import type { RedactionReason } from "../../lib/message-redaction";
import {
  LOOKUP_FAILED_WORDS,
  parseMessageDeletionPreview,
  type DeletedMessage,
  type MessageDeletionPreview,
} from "../../lib/message-deletion";
import { readApiError, readJsonSafe } from "../../lib/shared";
import {
  buildEditMessagePatchBody,
  parseDeleteMessageResponse,
  parseEditMessageResponse,
} from "../../lib/workspace-shell-model";

export type MessageMutationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly unauthorized: true }
  | {
      readonly ok: false;
      readonly unauthorized: false;
      readonly message: string;
    };

const REMOVAL_TIMEOUT_MS = 15_000;

export type RedactionResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number | null };

export async function submitMessageRedaction(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId: string;
  readonly messageId: string;
  readonly reason: RedactionReason;
}): Promise<RedactionResult> {
  try {
    const response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/compliance/messages/${params.messageId}/redact`,
      {
        method: "POST",
        cache: "no-store",
        headers: {
          "content-type": "application/json",
          [EXPECTED_WORKSPACE_ID_HEADER]: params.expectedWorkspaceId,
        },
        body: JSON.stringify({ reason: params.reason }),
        signal: AbortSignal.timeout(REMOVAL_TIMEOUT_MS),
      },
    );
    if (!response.ok) return { ok: false, status: response.status };
    return parseRedaction(await readJsonSafe(response)) === undefined
      ? { ok: false, status: null }
      : { ok: true };
  } catch {
    return { ok: false, status: null };
  }
}

const SAVE_TIMEOUT_MS = 30_000;

export async function submitMessageEdit(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId?: string | undefined;
  readonly conversationId: string;
  readonly messageId: string;
  readonly blocks: readonly [ClientMessageBlockDto, ...ClientMessageBlockDto[]];
  readonly expectedRevision: number;
  readonly explicitMentionIds: readonly string[];
}): Promise<MessageMutationResult> {
  try {
    const response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages`,
      {
        method: "PATCH",
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          ...(params.expectedWorkspaceId !== undefined
            ? { [EXPECTED_WORKSPACE_ID_HEADER]: params.expectedWorkspaceId }
            : {}),
        },
        body: JSON.stringify(
          buildEditMessagePatchBody({
            conversationId: params.conversationId,
            messageId: params.messageId,
            blocks: params.blocks,
            expectedRevision: params.expectedRevision,
            mentionsDirty: false,
            explicitMentionIds: params.explicitMentionIds,
          }),
        ),
      },
    );
    if (response.status === 401) {
      return { ok: false, unauthorized: true };
    }
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    if (!response.ok) {
      return {
        ok: false,
        unauthorized: false,
        message: readApiError(payload, "Unable to save message edit."),
      };
    }
    if (parseEditMessageResponse(payload) === undefined) {
      return {
        ok: false,
        unauthorized: false,
        message: "Received an invalid edit response.",
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      unauthorized: false,
      message:
        "Nech does not know if your change is saved. Check your connection and try again.",
    };
  }
}

const NOT_DELETED_WORDS = "Nech could not delete the message. Try again.";
const NO_ANSWER = {
  ok: false,
  unauthorized: false,
  message:
    "No answer from the server. Check your connection and try again. A second press is safe.",
} as const satisfies MessageMutationResult;

export type MessageDeleteResult =
  | { readonly ok: true; readonly answer: DeletedMessage }
  | Extract<MessageMutationResult, { readonly ok: false }>;

export async function submitMessageDelete(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId?: string | undefined;
  readonly conversationId: string;
  readonly messageId: string;
  readonly filesToDelete?: readonly string[] | undefined;
}): Promise<MessageDeleteResult> {
  const { filesToDelete = [] } = params;
  try {
    const url = new URL(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages`,
      window.location.origin,
    );
    url.searchParams.set("conversationId", params.conversationId);
    url.searchParams.set("messageId", params.messageId);
    if (filesToDelete.length > 0) {
      url.searchParams.set("deleteFiles", "true");
      url.searchParams.set("artefactIds", filesToDelete.join(","));
    }
    const response = await fetchWorkspaceApi(url.toString(), {
      method: "DELETE",
      headers: {
        accept: "application/json",
        ...(params.expectedWorkspaceId !== undefined
          ? { [EXPECTED_WORKSPACE_ID_HEADER]: params.expectedWorkspaceId }
          : {}),
      },
      signal: AbortSignal.timeout(REMOVAL_TIMEOUT_MS),
    });
    if (response.status === 401) {
      return { ok: false, unauthorized: true };
    }
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        ok: false,
        unauthorized: false,
        message:
          response.status >= 500
            ? NOT_DELETED_WORDS
            : readApiError(payload, NOT_DELETED_WORDS),
      };
    }
    const answer = parseDeleteMessageResponse(payload);
    return answer === undefined ? NO_ANSWER : { ok: true, answer };
  } catch {
    return NO_ANSWER;
  }
}

export async function lookUpMessageDeletion(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId: string;
  readonly conversationId: string;
  readonly messageId: string;
  readonly signal: AbortSignal;
}): Promise<MessageDeletionPreview> {
  const query = new URLSearchParams({
    conversationId: params.conversationId,
    messageId: params.messageId,
  });
  const response = await fetchWorkspaceApi(
    `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages/deletion?${query}`,
    {
      method: "GET",
      cache: "no-store",
      headers: {
        accept: "application/json",
        [EXPECTED_WORKSPACE_ID_HEADER]: params.expectedWorkspaceId,
      },
      signal: params.signal,
    },
  );
  if (response.status === 401) {
    window.location.assign("/login");
    throw new Error("Session expired.");
  }
  const preview = response.ok
    ? parseMessageDeletionPreview(await readJsonSafe(response))
    : undefined;
  if (preview === undefined) {
    throw new Error(LOOKUP_FAILED_WORDS);
  }
  return preview;
}
