import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  parseConnectionId,
  parseConversationId,
  parseDeliveryId,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
} from "@nech/auth";
import { Effect, Schema } from "effect";
import {
  classifyAttemptOutcome,
  computeRetryDelayMs,
  DELIVERY_CLAIM_CUTOFF_MS,
  DELIVERY_MAX_RETRY_DELAY_MS,
  DELIVERY_MIN_RETRY_DELAY_MS,
  DELIVERY_TASK_MAX_DURATION_SECONDS,
  MessageAppendedWebhookSchema,
  parseInboxPollQuery,
  parseListDeliveriesQuery,
  parseRedriveDeliveriesCommand,
  toMessageAppendedWebhookPayload,
} from "../src";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("packages/domain pure delivery classifier, backoff, webhook payload, and query parsers", () => {
  test("[control:b09-retry-classifier] classifies every HTTP boundary, egress failure, and signing failure exhaustively and clamps jittered backoff", () => {
    expect(DELIVERY_TASK_MAX_DURATION_SECONDS).toBe(60);
    expect(DELIVERY_CLAIM_CUTOFF_MS).toBe(35_000);
    expect(DELIVERY_CLAIM_CUTOFF_MS + 20_000).toBeLessThan(
      DELIVERY_TASK_MAX_DURATION_SECONDS * 1000,
    );

    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 199 }),
    ).toEqual({
      kind: "terminal",
      code: "HTTP_UNEXPECTED_STATUS",
      httpStatus: 199,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 200 }),
    ).toEqual({
      kind: "sent",
      httpStatus: 200,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 299 }),
    ).toEqual({
      kind: "sent",
      httpStatus: 299,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 399 }),
    ).toEqual({
      kind: "terminal",
      code: "HTTP_UNEXPECTED_STATUS",
      httpStatus: 399,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 400 }),
    ).toEqual({
      kind: "terminal",
      code: "HTTP_4XX",
      httpStatus: 400,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 408 }),
    ).toEqual({
      kind: "transient",
      code: "HTTP_408",
      httpStatus: 408,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 429 }),
    ).toEqual({
      kind: "transient",
      code: "HTTP_429",
      httpStatus: 429,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 499 }),
    ).toEqual({
      kind: "terminal",
      code: "HTTP_4XX",
      httpStatus: 499,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 500 }),
    ).toEqual({
      kind: "transient",
      code: "HTTP_5XX",
      httpStatus: 500,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 599 }),
    ).toEqual({
      kind: "transient",
      code: "HTTP_5XX",
      httpStatus: 599,
    });
    expect(
      classifyAttemptOutcome({ _tag: "HttpResponse", status: 600 }),
    ).toEqual({
      kind: "terminal",
      code: "HTTP_UNEXPECTED_STATUS",
      httpStatus: null,
    });

    expect(
      classifyAttemptOutcome({ _tag: "RedirectRefused", status: 302 }),
    ).toEqual({
      kind: "terminal",
      code: "REDIRECT_REFUSED",
      httpStatus: 302,
    });
    expect(
      classifyAttemptOutcome({ _tag: "DestinationRejected", reason: "syntax" }),
    ).toEqual({
      kind: "terminal",
      code: "DESTINATION_SYNTAX",
      httpStatus: null,
    });
    expect(
      classifyAttemptOutcome({
        _tag: "DestinationRejected",
        reason: "address",
      }),
    ).toEqual({
      kind: "terminal",
      code: "DESTINATION_ADDRESS",
      httpStatus: null,
    });
    expect(
      classifyAttemptOutcome({ _tag: "DnsFailure", phase: "timeout" }),
    ).toEqual({
      kind: "transient",
      code: "DNS_FAILURE",
      httpStatus: null,
    });
    expect(classifyAttemptOutcome({ _tag: "Timeout", phase: "total" })).toEqual(
      {
        kind: "transient",
        code: "TIMEOUT",
        httpStatus: null,
      },
    );
    expect(classifyAttemptOutcome({ _tag: "TransportError" })).toEqual({
      kind: "transient",
      code: "TRANSPORT_ERROR",
      httpStatus: null,
    });
    expect(classifyAttemptOutcome({ _tag: "ResponseBodyTooLarge" })).toEqual({
      kind: "terminal",
      code: "RESPONSE_TOO_LARGE",
      httpStatus: null,
    });
    expect(classifyAttemptOutcome({ _tag: "MissingSigningSecret" })).toEqual({
      kind: "terminal",
      code: "MISSING_SIGNING_SECRET",
      httpStatus: null,
    });
    expect(classifyAttemptOutcome({ _tag: "SecretUnreadable" })).toEqual({
      kind: "terminal",
      code: "SECRET_UNREADABLE",
      httpStatus: null,
    });
    expect(classifyAttemptOutcome({ _tag: "TargetRevoked" })).toEqual({
      kind: "terminal",
      code: "TARGET_REVOKED",
      httpStatus: null,
    });

    expect(computeRetryDelayMs(1, 0)).toBe(DELIVERY_MIN_RETRY_DELAY_MS);
    expect(computeRetryDelayMs(1, 1)).toBe(18_750);
    expect(computeRetryDelayMs(2, 0)).toBe(22_500);
    expect(computeRetryDelayMs(2, 1)).toBe(37_500);
    expect(computeRetryDelayMs(7, 0)).toBe(675_000);
    expect(computeRetryDelayMs(7, 1)).toBe(DELIVERY_MAX_RETRY_DELAY_MS);
    expect(computeRetryDelayMs(8, 1)).toBe(DELIVERY_MAX_RETRY_DELAY_MS);
  });

  test("[control:b09-payload] builds schema-valid live and tombstone message.appended payloads preserving 64-bit sequences", () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const delId = must(parseDeliveryId(randomUUID()));
    const connId = must(parseConnectionId(randomUUID()));
    const recId = must(parseParticipantId(randomUUID()));
    const convId = must(parseConversationId(randomUUID()));
    const msgId = must(parseMessageId(randomUUID()));
    const senderId = must(parseParticipantId(randomUUID()));
    const postedAt = new Date("2026-12-07T12:00:00.000Z");
    const deletedAt = new Date("2026-12-07T12:01:00.000Z");

    const livePayload = toMessageAppendedWebhookPayload({
      workspaceId: wsId,
      deliveryId: delId,
      connectionId: connId,
      recipientParticipantId: recId,
      conversation: {
        id: convId,
        kind: "public_channel",
        channelSlug: "general",
        channelName: "General",
      },
      message: {
        status: "live",
        id: msgId,
        conversationId: convId,
        senderParticipantId: senderId,
        senderDisplayName: "Alice",
        sequence: 9007199254740993n,
        kind: "message",
        requestId: null,
        correlationId: null,
        causationId: null,
        postedAt,
        threadRootMessageId: null,
        broadcastToChannel: false,
        replyCount: 2,
        latestReplyAt: postedAt,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        blocks: [{ type: "text", text: "hi" }],
        mentions: [],
      },
    });
    const decodedLive = Schema.decodeUnknownSync(MessageAppendedWebhookSchema)(
      livePayload,
    );
    expect(decodedLive.data.message.sequence).toBe("9007199254740993");
    expect(decodedLive.data.message.kind).toBe("message");
    expect(JSON.stringify(decodedLive)).toContain(
      '"sequence":"9007199254740993"',
    );

    const reqId = "99999999-9999-4999-8999-999999999999";
    const requestPayload = toMessageAppendedWebhookPayload({
      workspaceId: wsId,
      deliveryId: delId,
      connectionId: connId,
      recipientParticipantId: recId,
      conversation: {
        id: convId,
        kind: "public_channel",
        channelSlug: "general",
        channelName: "General",
      },
      message: {
        status: "live",
        id: msgId,
        conversationId: convId,
        senderParticipantId: senderId,
        senderDisplayName: "Alice",
        sequence: 9007199254740994n,
        kind: "request",
        requestId: reqId,
        correlationId: reqId,
        causationId: null,
        postedAt,
        threadRootMessageId: null,
        broadcastToChannel: false,
        replyCount: 0,
        latestReplyAt: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt: null,
        blocks: [
          { type: "text", text: "Request: Deploy\n\nPlease ship." },
          {
            type: "request_ref",
            requestId: reqId,
            action: "create",
            status: "requested",
          },
        ],
        mentions: [],
      },
    });
    const decodedRequest = Schema.decodeUnknownSync(
      MessageAppendedWebhookSchema,
    )(requestPayload);
    expect(decodedRequest.data.message.kind).toBe("request");
    expect(decodedRequest.data.message.requestId).toBe(reqId);
    expect(decodedRequest.data.message.blocks.length).toBe(2);

    const deletedPayload = toMessageAppendedWebhookPayload({
      workspaceId: wsId,
      deliveryId: delId,
      connectionId: connId,
      recipientParticipantId: recId,
      conversation: {
        id: convId,
        kind: "dm",
        channelSlug: null,
        channelName: null,
      },
      message: {
        status: "deleted",
        id: msgId,
        conversationId: convId,
        senderParticipantId: senderId,
        senderDisplayName: "Former Member",
        sequence: 9007199254740993n,
        kind: "message",
        requestId: null,
        correlationId: null,
        causationId: null,
        postedAt,
        threadRootMessageId: null,
        broadcastToChannel: false,
        replyCount: 0,
        latestReplyAt: null,
        revisionCount: 0,
        editedAt: null,
        deletedAt,
        blocks: [],
        mentions: [],
      },
    });
    const decodedDeleted = Schema.decodeUnknownSync(
      MessageAppendedWebhookSchema,
    )(deletedPayload);
    expect(decodedDeleted.data.message.status).toBe("deleted");
    expect(decodedDeleted.data.message.blocks).toEqual([]);

    const pollQuery = Effect.runSync(
      parseInboxPollQuery({
        afterCursor: "9007199254740993",
        limit: 25,
        unreadOnly: true,
      }),
    );
    expect(pollQuery).toEqual({
      afterCursor: 9007199254740993n,
      limit: 25,
      unreadOnly: true,
    });

    const listQuery = Effect.runSync(
      parseListDeliveriesQuery({ status: "dead_letter", limit: 20 }),
    );
    expect(listQuery).toEqual({ status: "dead_letter", limit: 20 });

    const singleRedrive = Effect.runSync(
      parseRedriveDeliveriesCommand({ mode: "single", deliveryId: delId }),
    );
    expect(singleRedrive).toEqual({ mode: "single", deliveryId: delId });

    const batchRedrive = Effect.runSync(
      parseRedriveDeliveriesCommand({ mode: "batch", connectionId: connId }),
    );
    expect(batchRedrive).toEqual({
      mode: "batch",
      connectionId: connId,
      limit: 50,
    });
  });
});
