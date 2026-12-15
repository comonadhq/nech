import { describe, expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import {
  parseConnectionId,
  parseConversationId,
  parseDeliveryId,
  parseParticipantId,
  parseWorkspaceId,
} from "@nech/auth";
import type { DeliveryPayloadRecord, LoadedDeliveryPayload } from "@nech/db";
import { buildDeliveryWebhookBody } from "../src/delivery-sender";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const GOLDEN_FROM_MAIN = {
  rootWithTwoReplies: {
    rawBody:
      '{"type":"message.appended","timestamp":"2026-12-01T10:00:00.123Z","data":{"workspaceId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d01","deliveryId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d02","connectionId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d03","recipientParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d04","conversation":{"id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","kind":"public_channel","channelSlug":"general","channelName":"General"},"message":{"status":"live","id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d10","conversationId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","senderParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d06","senderDisplayName":"Alice","sequence":"41","kind":"message","requestId":null,"handoffId":null,"knowledgeRequestId":null,"correlationId":null,"causationId":null,"postedAt":"2026-12-01T10:00:00.123Z","threadRootMessageId":null,"broadcastToChannel":false,"replyCount":2,"latestReplyAt":"2026-12-01T10:30:00.000Z","revisionCount":1,"editedAt":"2026-12-01T10:05:00.000Z","deletedAt":null,"blocks":[{"type":"text","text":"Ship the   thread-first view @bob"}],"mentions":[{"participantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d07","handle":"bob","displayName":"Bob","source":"inline"}]}}}',
    signature: "v1,In3x6/4jVloRFekaCR900fqneTvo/6SWod+DJ2vLAlo=",
  },
  deletedRoot: {
    rawBody:
      '{"type":"message.appended","timestamp":"2026-12-01T11:00:00.000Z","data":{"workspaceId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d01","deliveryId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d02","connectionId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d03","recipientParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d04","conversation":{"id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","kind":"public_channel","channelSlug":"general","channelName":"General"},"message":{"status":"deleted","id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d11","conversationId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","senderParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d06","senderDisplayName":"Former Member","sequence":"42","kind":"message","requestId":null,"handoffId":null,"knowledgeRequestId":null,"correlationId":null,"causationId":null,"postedAt":"2026-12-01T11:00:00.000Z","threadRootMessageId":null,"broadcastToChannel":false,"replyCount":1,"latestReplyAt":"2026-12-01T11:05:00.000Z","revisionCount":0,"editedAt":null,"deletedAt":"2026-12-01T11:10:00.000Z","blocks":[],"mentions":[]}}}',
    signature: "v1,z4hdyHJKvbJ+q91ZPiIZ056RP9VykUufRIAuCFuihFM=",
  },
  broadcastReply: {
    rawBody:
      '{"type":"message.appended","timestamp":"2026-12-01T12:00:00.000Z","data":{"workspaceId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d01","deliveryId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d02","connectionId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d03","recipientParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d04","conversation":{"id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","kind":"public_channel","channelSlug":"general","channelName":"General"},"message":{"status":"live","id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d12","conversationId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","senderParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d06","senderDisplayName":"Alice","sequence":"43","kind":"message","requestId":null,"handoffId":null,"knowledgeRequestId":null,"correlationId":null,"causationId":null,"postedAt":"2026-12-01T12:00:00.000Z","threadRootMessageId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d10","broadcastToChannel":true,"replyCount":0,"latestReplyAt":null,"revisionCount":0,"editedAt":null,"deletedAt":null,"blocks":[{"type":"text","text":"Also sent to channel"}],"mentions":[]}}}',
    signature: "v1,WoNpy6nhUQt39yKdb6HiOijoR0ObImtzKc+R5Nob1Jw=",
  },
  delayedRootAfterFirstReply: {
    rawBody:
      '{"type":"message.appended","timestamp":"2026-12-01T13:00:00.000Z","data":{"workspaceId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d01","deliveryId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d02","connectionId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d03","recipientParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d04","conversation":{"id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","kind":"public_channel","channelSlug":"general","channelName":"General"},"message":{"status":"live","id":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d13","conversationId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05","senderParticipantId":"6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d06","senderDisplayName":"Alice","sequence":"44","kind":"message","requestId":null,"handoffId":null,"knowledgeRequestId":null,"correlationId":null,"causationId":null,"postedAt":"2026-12-01T13:00:00.000Z","threadRootMessageId":null,"broadcastToChannel":false,"replyCount":1,"latestReplyAt":"2026-12-01T13:01:00.000Z","revisionCount":0,"editedAt":null,"deletedAt":null,"blocks":[{"type":"text","text":"Delayed root"}],"mentions":[]}}}',
    signature: "v1,AMlTUtJLaBjt0J7ghU/mKWYiTbnqWCh/TmIkA9luI7c=",
  },
} as const;

const SIGNING_KEY = Buffer.from("b16-golden-signing-key-0123456789", "utf8");
const SIGNED_AT_SECONDS = 1764583200;

function signV1(webhookId: string, rawBody: string): string {
  const digest = createHmac("sha256", SIGNING_KEY)
    .update(`${webhookId}.${String(SIGNED_AT_SECONDS)}.${rawBody}`)
    .digest("base64");
  return `v1,${digest}`;
}

const workspaceId = must(
  parseWorkspaceId("6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d01"),
);
const conversationId = must(
  parseConversationId("6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d05"),
);
const senderId = "6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d06";

function payload(
  message: DeliveryPayloadRecord["rawMessage"],
  replyCount: number,
  latestReplyAt: Date | null,
  mentions: DeliveryPayloadRecord["mentions"],
): DeliveryPayloadRecord {
  return {
    deliveryId: must(parseDeliveryId("6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d02")),
    connectionId: must(
      parseConnectionId("6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d03"),
    ),
    recipientParticipantId: must(
      parseParticipantId("6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d04"),
    ),
    destinationUrl: "https://hooks.example.test/nech",
    targetActive: true,
    conversationId,
    conversationKind: "public_channel",
    channelSlug: "general",
    channelName: "General",
    rawMessage: message,
    replyCount,
    latestReplyAt,
    mentions,
    envelopes: [],
  };
}

function rawMessage(
  overrides: Partial<DeliveryPayloadRecord["rawMessage"]> &
    Pick<DeliveryPayloadRecord["rawMessage"], "id" | "sequence" | "postedAt">,
): DeliveryPayloadRecord["rawMessage"] {
  return {
    conversationId,
    senderParticipantId: senderId,
    senderDisplayName: "Alice",
    kind: "message",
    requestId: null,
    handoffId: null,
    knowledgeRequestId: null,
    correlationId: null,
    causationId: null,
    threadRootMessageId: null,
    broadcastToChannel: false,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    blocks: [],
    ...overrides,
  };
}

const PAYLOADS = {
  rootWithTwoReplies: payload(
    rawMessage({
      id: "6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d10",
      sequence: 41n,
      postedAt: new Date("2026-12-01T10:00:00.123Z"),
      revisionCount: 1,
      editedAt: new Date("2026-12-01T10:05:00.000Z"),
      blocks: [{ type: "text", text: "Ship the   thread-first view @bob" }],
    }),
    2,
    new Date("2026-12-01T10:30:00.000Z"),
    [
      {
        participantId: must(
          parseParticipantId("6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d07"),
        ),
        displayName: "Bob",
        handle: "bob",
        source: "inline",
      },
    ],
  ),
  deletedRoot: payload(
    rawMessage({
      id: "6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d11",
      sequence: 42n,
      postedAt: new Date("2026-12-01T11:00:00.000Z"),
      senderDisplayName: null,
      deletedAt: new Date("2026-12-01T11:10:00.000Z"),
    }),
    1,
    new Date("2026-12-01T11:05:00.000Z"),
    [],
  ),
  broadcastReply: payload(
    rawMessage({
      id: "6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d12",
      sequence: 43n,
      postedAt: new Date("2026-12-01T12:00:00.000Z"),
      threadRootMessageId: "6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d10",
      broadcastToChannel: true,
      blocks: [{ type: "text", text: "Also sent to channel" }],
    }),
    0,
    null,
    [],
  ),
  delayedRootAfterFirstReply: payload(
    rawMessage({
      id: "6f1c2a52-0a6b-4c3e-9d1e-1f2a3b4c5d13",
      sequence: 44n,
      postedAt: new Date("2026-12-01T13:00:00.000Z"),
      blocks: [{ type: "text", text: "Delayed root" }],
    }),
    1,
    new Date("2026-12-01T13:01:00.000Z"),
    [],
  ),
} as const;

const GOLDEN_CASES: readonly (keyof typeof PAYLOADS)[] = [
  "rootWithTwoReplies",
  "deletedRoot",
  "broadcastReply",
  "delayedRootAfterFirstReply",
];

describe("B16 frozen signed webhook bytes", () => {
  test.each(GOLDEN_CASES)(
    "[control:b16-delivery-golden] %s keeps the exact signed bytes captured from main at f7646f3",
    (name) => {
      const built = buildDeliveryWebhookBody(workspaceId, PAYLOADS[name]);
      expect(built).toEqual({
        ok: true,
        rawBody: GOLDEN_FROM_MAIN[name].rawBody,
      });
      if (!built.ok) return;
      expect(signV1(`msg_${name}`, built.rawBody)).toBe(
        GOLDEN_FROM_MAIN[name].signature,
      );
      expect(built.rawBody.includes('"senderHandle"')).toBe(false);
      expect(built.rawBody.includes('"latestReply"')).toBe(false);
    },
  );

  test("a delayed root delivered after its first reply and then replayed signs the same bytes", () => {
    const first = buildDeliveryWebhookBody(
      workspaceId,
      PAYLOADS.delayedRootAfterFirstReply,
    );
    const replay = buildDeliveryWebhookBody(
      workspaceId,
      PAYLOADS.delayedRootAfterFirstReply,
    );
    expect(first).toEqual({
      ok: true,
      rawBody: GOLDEN_FROM_MAIN.delayedRootAfterFirstReply.rawBody,
    });
    expect(replay).toEqual(first);
  });
});

test("the full load variant retains the frozen bytes", () => {
  const build = (loaded: LoadedDeliveryPayload) => {
    if (loaded.mode !== "full") throw new Error("expected full delivery");
    return buildDeliveryWebhookBody(workspaceId, loaded.record);
  };
  expect(build({ mode: "full", record: PAYLOADS.broadcastReply })).toEqual({
    ok: true,
    rawBody: GOLDEN_FROM_MAIN.broadcastReply.rawBody,
  });
});
