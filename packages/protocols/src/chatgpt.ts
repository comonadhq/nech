import { UuidStringSchema } from "@nech/domain";
import { redactSecrets } from "@nech/runtime";
import { Schema } from "effect";
import {
  verifyStandardWebhookHeaders,
  type VerifiedProviderWebhook,
  type VerifyWebhookParams,
  type WebhookResult,
} from "./webhook";

export const ChatGptMcpEventSchema = Schema.Struct({
  eventId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  eventType: Schema.Literal("mcp.message.created"),
  connectionId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  conversationId: UuidStringSchema,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16000)),
});

export type ChatGptMcpEvent = Schema.Schema.Type<typeof ChatGptMcpEventSchema>;

const chatGptEventStandardSchema = Schema.toStandardSchemaV1(
  ChatGptMcpEventSchema,
  { parseOptions: { onExcessProperty: "error" } },
);

export async function verifyChatGptWebhook(
  params: VerifyWebhookParams,
): Promise<WebhookResult<VerifiedProviderWebhook>> {
  if (params.target.provider !== "chatgpt") {
    return {
      ok: false,
      error: {
        _tag: "ConnectionMismatch",
        reason: "webhook target provider mismatch",
      },
    };
  }

  const headerCheck = verifyStandardWebhookHeaders(
    params.headers,
    params.rawBody,
    params.target.signingSecret,
    params.nowMs,
    params.toleranceSeconds,
  );
  if (!headerCheck.ok) return headerCheck;

  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(params.rawBody);
  } catch {
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: "malformed ChatGPT webhook JSON body",
      },
    };
  }

  const validated =
    await chatGptEventStandardSchema["~standard"].validate(parsedBody);
  if (validated.issues !== undefined) {
    const first = validated.issues[0]?.message ?? "invalid ChatGPT event";
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: redactSecrets(
          first === "Expected no excess property"
            ? "unexpected property in ChatGPT event"
            : first,
          [params.target.signingSecret],
        ),
      },
    };
  }

  const event = validated.value;
  if (event.eventId !== headerCheck.value.webhookId) {
    return {
      ok: false,
      error: {
        _tag: "ConnectionMismatch",
        reason: "webhook eventId does not match webhook-id header",
      },
    };
  }

  if (
    event.connectionId.toLowerCase() !==
      params.target.connectionId.toLowerCase() ||
    event.workspaceId.toLowerCase() !== params.target.workspaceId.toLowerCase()
  ) {
    return {
      ok: false,
      error: {
        _tag: "ConnectionMismatch",
        reason: "ChatGPT webhook connection or workspace binding mismatch",
      },
    };
  }

  return {
    ok: true,
    value: {
      provider: "chatgpt",
      eventId: event.eventId,
      timestampSec: headerCheck.value.timestampSec,
      connectionId: params.target.connectionId,
      workspaceId: params.target.workspaceId,
      sendInput: {
        conversationId: event.conversationId,
        idempotencyKey: `chatgpt:${event.eventId}`,
        blocks: [{ type: "text", text: event.text }],
      },
    },
  };
}
