import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import { fetchWorkspaceApi } from "./workspace-fetch";
import type { SendOutcome } from "./chat-memory";
import type { ChatScope } from "./chat-scope";
import { toRetrySendInput, type PendingSubmission } from "./pending-send";
import { readApiError, readApiErrorDto, readJsonSafe } from "./shared";
import { parseSendMessageResponse } from "./workspace-shell-model";

const SEND_TIMEOUT_MS = 30_000;
const UNCONFIRMED = {
  kind: "failed",
  reason:
    "No answer from the server. Retry is safe, because one message arrives only once.",
  mayHaveArrived: true,
} as const satisfies SendOutcome;
const FILE_GONE = {
  kind: "failed",
  reason:
    "A file of this message is not here any more. Nech can send the message only without that file.",
  mayHaveArrived: false,
  isFileGone: true,
} as const satisfies SendOutcome;
const NO_CAUSE_NAMED: ReadonlySet<string> = new Set([
  "invalid request payload",
  "conversationId, idempotencyKey, and non-empty text blocks are required",
]);
const REFUSED_WITHOUT_TEXT =
  "Nech takes no message without a text now. Retry in a few minutes, or delete it and write a new one with a text.";

export async function sendChatMessage(
  scope: ChatScope,
  submission: PendingSubmission,
): Promise<SendOutcome> {
  try {
    const response = await fetchWorkspaceApi(
      `/api/workspaces/${encodeURIComponent(scope.workspaceSlug)}/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
          [EXPECTED_WORKSPACE_ID_HEADER]: scope.workspaceId,
        },
        signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
        body: JSON.stringify(toRetrySendInput(submission)),
      },
    );
    if (response.status === 401) return { kind: "signed-out" };
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      switch (readApiErrorDto(payload)?.code) {
        case "ARTEFACT_UNAVAILABLE":
          return FILE_GONE;
        case "IDEMPOTENCY_CONFLICT":
          return { kind: "key-used" };
      }
      const reason = readApiError(payload, UNCONFIRMED.reason);
      return {
        kind: "failed",
        reason:
          submission.text === "" && NO_CAUSE_NAMED.has(reason)
            ? REFUSED_WITHOUT_TEXT
            : reason,
        mayHaveArrived: response.status >= 500,
        ...(response.status === 403 || response.status === 404
          ? { isRefused: true }
          : {}),
      };
    }
    const sent = parseSendMessageResponse(payload);
    return sent === undefined
      ? UNCONFIRMED
      : { kind: "sent", messageId: sent.id, sequence: sent.sequence };
  } catch {
    return UNCONFIRMED;
  }
}
