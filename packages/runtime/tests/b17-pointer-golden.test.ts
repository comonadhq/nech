import { expect, test } from "bun:test";
import {
  parseDeliveryId,
  parseConversationId,
  parseWorkspaceId,
  parseParticipantId,
  parseConnectionId,
  parseMessageId,
  formatSigningSecret,
  type Result,
} from "@nech/auth";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import { buildPointerWakeWebhookBody } from "../src/delivery-sender";

function must<T>(result: Result<T, string>): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}
test("[control:b17-pointer-golden] the exact eight-key body signs with the delivery id", () => {
  const deliveryId = must(
    parseDeliveryId("11111111-1111-4111-8111-111111111111"),
  );
  const conversationId = must(
    parseConversationId("33333333-3333-4333-8333-333333333333"),
  );
  const raw = buildPointerWakeWebhookBody({
    deliveryId,
    conversationId,
    connectionId: must(
      parseConnectionId("55555555-5555-4555-8555-555555555555"),
    ),
    recipientParticipantId: must(
      parseParticipantId("66666666-6666-4666-8666-666666666666"),
    ),
    destinationUrl: "https://hooks.acme-agent.dev/",
    envelopes: [],
    targetActive: true,
    pointer: {
      deliveryId,
      conversationId,
      workspaceId: must(
        parseWorkspaceId("22222222-2222-4222-8222-222222222222"),
      ),
      messageId: must(parseMessageId("44444444-4444-4444-8444-444444444444")),
      sequence: 42n,
      threadRootMessageId: null,
      postedAt: new Date("2026-12-14T00:00:00Z"),
    },
  });
  expect<string>(raw).toBe(
    '{"event":"message.appended","deliveryId":"11111111-1111-4111-8111-111111111111","workspaceId":"22222222-2222-4222-8222-222222222222","conversationId":"33333333-3333-4333-8333-333333333333","messageId":"44444444-4444-4444-8444-444444444444","sequence":"42","threadRootMessageId":null,"postedAt":"2026-12-14T00:00:00.000Z"}',
  );
  const key = Buffer.alloc(32, 13);
  const webhookId = "dlv_" + deliveryId;
  const timestampSec = 1797206400;
  const headers = new Headers({
    ...signOutboundWebhook([key], webhookId, timestampSec, raw),
  });
  expect(
    verifyStandardWebhookHeaders(
      headers,
      raw,
      formatSigningSecret(key),
      timestampSec * 1000,
    ),
  ).toEqual({ ok: true, value: { webhookId, timestampSec } });
});
