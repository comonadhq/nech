import { UuidStringSchema } from "@nech/domain";
import { redactSecrets } from "@nech/runtime";
import { Schema } from "effect";
import {
  verifyStandardWebhookHeaders,
  type VerifiedProviderWebhook,
  type VerifyWebhookParams,
  type WebhookResult,
} from "./webhook";

export const GrokBotEventSchema = Schema.Struct({
  eventId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)),
  eventType: Schema.Literal("grok.message.received"),
  connectionId: UuidStringSchema,
  workspaceId: UuidStringSchema,
  conversationId: UuidStringSchema,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(16000)),
});

export type GrokBotEvent = Schema.Schema.Type<typeof GrokBotEventSchema>;

const grokEventStandardSchema = Schema.toStandardSchemaV1(GrokBotEventSchema, {
  parseOptions: { onExcessProperty: "error" },
});

export async function verifyGrokWebhook(
  params: VerifyWebhookParams,
): Promise<WebhookResult<VerifiedProviderWebhook>> {
  if (params.target.provider !== "grok") {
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
        reason: "malformed Grok webhook JSON body",
      },
    };
  }

  const validated =
    await grokEventStandardSchema["~standard"].validate(parsedBody);
  if (validated.issues !== undefined) {
    const first = validated.issues[0]?.message ?? "invalid Grok event";
    return {
      ok: false,
      error: {
        _tag: "MalformedPayload",
        reason: redactSecrets(
          first === "Expected no excess property"
            ? "unexpected property in Grok event"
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
        reason: "Grok webhook connection or workspace binding mismatch",
      },
    };
  }

  return {
    ok: true,
    value: {
      provider: "grok",
      eventId: event.eventId,
      timestampSec: headerCheck.value.timestampSec,
      connectionId: params.target.connectionId,
      workspaceId: params.target.workspaceId,
      sendInput: {
        conversationId: event.conversationId,
        idempotencyKey: `grok:${event.eventId}`,
        blocks: [{ type: "text", text: event.text }],
      },
    },
  };
}
