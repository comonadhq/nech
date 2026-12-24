"use client";

import type { TextBlockDto } from "@nech/contracts";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../../lib/active-workspace";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import { complianceRequest, parseRedaction } from "../../lib/compliance-model";
import { readApiError } from "../../lib/shared";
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

export async function submitMessageRedaction(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId?: string | undefined;
  readonly messageId: string;
  readonly reason: string;
}): Promise<MessageMutationResult> {
  try {
    await complianceRequest(
      "/api/workspaces/" +
        encodeURIComponent(params.workspaceSlug) +
        "/compliance/messages/" +
        params.messageId +
        "/redact",
      parseRedaction,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(params.expectedWorkspaceId !== undefined
            ? { [EXPECTED_WORKSPACE_ID_HEADER]: params.expectedWorkspaceId }
            : {}),
        },
        body: JSON.stringify({ reason: params.reason }),
      },
    );
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      unauthorized: false,
      message: err instanceof Error ? err.message : "Redaction failed",
    };
  }
}

export async function submitMessageEdit(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId?: string | undefined;
  readonly conversationId: string;
  readonly messageId: string;
  readonly blocks: readonly [TextBlockDto, ...TextBlockDto[]];
  readonly expectedRevision: number;
  readonly explicitMentionIds: readonly string[];
}): Promise<MessageMutationResult> {
  try {
    const response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages`,
      {
        method: "PATCH",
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
      message: "Network error while saving edit.",
    };
  }
}

export async function submitMessageDelete(params: {
  readonly workspaceSlug: string;
  readonly expectedWorkspaceId?: string | undefined;
  readonly conversationId: string;
  readonly messageId: string;
}): Promise<MessageMutationResult> {
  try {
    const url = new URL(
      `/api/workspaces/${encodeURIComponent(params.workspaceSlug)}/messages`,
      window.location.origin,
    );
    url.searchParams.set("conversationId", params.conversationId);
    url.searchParams.set("messageId", params.messageId);
    const response = await fetchWorkspaceApi(url.toString(), {
      method: "DELETE",
      headers: {
        accept: "application/json",
        ...(params.expectedWorkspaceId !== undefined
          ? { [EXPECTED_WORKSPACE_ID_HEADER]: params.expectedWorkspaceId }
          : {}),
      },
    });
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
        message: readApiError(payload, "Unable to delete message."),
      };
    }
    if (parseDeleteMessageResponse(payload) === undefined) {
      return {
        ok: false,
        unauthorized: false,
        message: "Received an invalid delete response.",
      };
    }
    return { ok: true };
  } catch {
    return {
      ok: false,
      unauthorized: false,
      message: "Network error while deleting message.",
    };
  }
}
