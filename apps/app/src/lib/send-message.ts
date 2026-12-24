import { EXPECTED_WORKSPACE_ID_HEADER } from "./active-workspace";
import type { ChatScope, SendOutcome } from "./chat-memory";
import { toRetrySendInput, type PendingSubmission } from "./pending-send";
import { readApiError, readJsonSafe } from "./shared";
import { parseSendMessageResponse } from "./workspace-shell-model";

const SEND_TIMEOUT_MS = 30_000;
const UNCONFIRMED_REASON =
  "No answer from the server. Retry is safe, because one text arrives only once.";

export async function sendChatMessage(
  scope: ChatScope,
  submission: PendingSubmission,
): Promise<SendOutcome> {
  try {
    const response = await fetch(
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
      return {
        kind: "failed",
        reason: readApiError(payload, UNCONFIRMED_REASON),
      };
    }
    const sent = parseSendMessageResponse(payload);
    return sent === undefined
      ? { kind: "failed", reason: UNCONFIRMED_REASON }
      : { kind: "sent", messageId: sent.id, sequence: sent.sequence };
  } catch {
    return { kind: "failed", reason: UNCONFIRMED_REASON };
  }
}
