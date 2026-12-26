import {
  createRequest,
  transitionRequest,
  type TransitionRequestInputRecord,
} from "@nech/db";
import type { MessageId } from "@nech/auth";
import type { Fixture } from "./b17-schema-counts.test";
import type { Room } from "./one-side-fixture";
import { key, type Somebody } from "./pending-messages-fixture";

export async function requestTo(
  f: Fixture,
  by: Somebody,
  to: Somebody,
  conversationId: Room,
  options: {
    readonly title?: string;
    readonly body?: string;
    readonly thread?: MessageId | null;
  } = {},
) {
  const result = await createRequest(f.db, by.principal, {
    conversationId,
    assigneeParticipantId: to.id,
    title: options.title ?? "Look at the plan",
    body: options.body ?? "Please.",
    input: {},
    requiresReview: false,
    expiresInSeconds: 3600,
    threadRootMessageId: options.thread ?? null,
    causationMessageId: null,
    idempotencyKey: key(),
  });
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return { id: result.value.request.id, messageId: result.value.messageId };
}

export const stepOf = (
  f: Fixture,
  by: Somebody,
  requestId: TransitionRequestInputRecord["requestId"],
  action: "cancel" | "decline" | "accept" | "ask_input" | "respond",
  text: string | null,
) =>
  transitionRequest(f.db, by.principal, {
    requestId,
    action,
    note: action === "respond" ? null : text,
    responseText: action === "respond" ? text : null,
    responseData: null,
    expiresInSeconds: null,
    idempotencyKey: key(),
  });

export async function fateOfStep(step: ReturnType<typeof stepOf>) {
  const result = await step;
  if (result.ok) return "sent";
  return result.error.reason;
}
