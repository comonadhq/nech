import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs";
import {
  classifyMcpDeliveryOutcome,
  MCP_EVENT_MAX_PAYLOAD_BYTES,
  listMcpEventDefinitions,
  replaySubscriptionHistory,
  serializeMcpEventEnvelope,
  type McpDeliveryClassification,
  type McpDeliveryHttpOutcome,
  type McpEventEnvelopeInput,
  type SubscriptionHistory,
} from "../packages/domain/src/mcp-events";

const BASE_NOW_MS = Date.UTC(2026, 11, 18, 12, 0, 0);

const historySamples: readonly SubscriptionHistory[] = [
  {
    state: { subscriptions: [], nowMs: BASE_NOW_MS },
    actions: [
      {
        _tag: "subscribe",
        id: "sub_00000000000000000000000000000001",
        ownerKey: "connection:conn-1",
        verified: true,
        secretSha256: "a".repeat(64),
        ttlMs: 3_600_000,
        nowMs: BASE_NOW_MS,
      },
      {
        _tag: "subscribe",
        id: "sub_00000000000000000000000000000001",
        ownerKey: "connection:conn-1",
        verified: true,
        secretSha256: "b".repeat(64),
        ttlMs: 3_600_000,
        nowMs: BASE_NOW_MS + 60_000,
      },
      {
        _tag: "revoke_410",
        id: "sub_00000000000000000000000000000001",
        leaseToken: "1",
        expectedLeaseToken: "1",
        generation: 1,
        nowMs: BASE_NOW_MS + 65_000,
      },
    ],
  },
  {
    state: { subscriptions: [], nowMs: BASE_NOW_MS },
    actions: [
      {
        _tag: "subscribe",
        id: "sub_00000000000000000000000000000002",
        ownerKey: "connection:conn-1",
        verified: false,
        secretSha256: "c".repeat(64),
        ttlMs: 3_600_000,
        nowMs: BASE_NOW_MS,
      },
      {
        _tag: "tick",
        nowMs: BASE_NOW_MS + 10_000,
      },
    ],
  },
];

const envelopeSamples: readonly McpEventEnvelopeInput[] = [
  {
    eventId: "evt_00000000-0000-4000-8000-000000000001",
    name: "message.mentioned",
    timestamp: new Date(BASE_NOW_MS).toISOString(),
    payloadMode: "full",
    workspaceId: "00000000-0000-4000-8000-000000000010",
    conversationId: "00000000-0000-4000-8000-000000000020",
    messageId: "00000000-0000-4000-8000-000000000030",
    sequence: "7",
    threadRootMessageId: null,
    authorParticipantId: "00000000-0000-4000-8000-000000000040",
    createdAt: new Date(BASE_NOW_MS).toISOString(),
    text: "Hello Dots",
  },
  {
    eventId: "evt_00000000-0000-4000-8000-000000000002",
    name: "message.created",
    timestamp: new Date(BASE_NOW_MS).toISOString(),
    payloadMode: "full",
    workspaceId: "00000000-0000-4000-8000-000000000010",
    conversationId: "00000000-0000-4000-8000-000000000020",
    messageId: "00000000-0000-4000-8000-000000000031",
    sequence: "8",
    threadRootMessageId: null,
    authorParticipantId: "00000000-0000-4000-8000-000000000040",
    createdAt: new Date(BASE_NOW_MS).toISOString(),
    text: "x".repeat(MCP_EVENT_MAX_PAYLOAD_BYTES + 4096),
  },
  {
    eventId: "evt_00000000-0000-4000-8000-000000000003",
    name: "request.assigned",
    timestamp: new Date(BASE_NOW_MS).toISOString(),
    payloadMode: "pointer",
    workspaceId: "00000000-0000-4000-8000-000000000010",
    conversationId: "00000000-0000-4000-8000-000000000020",
    messageId: "00000000-0000-4000-8000-000000000032",
    sequence: "9",
    threadRootMessageId: null,
    authorParticipantId: "00000000-0000-4000-8000-000000000040",
    createdAt: new Date(BASE_NOW_MS).toISOString(),
    requestId: "00000000-0000-4000-8000-000000000050",
    text: "MUST-NOT-APPEAR",
  },
];

const outcomeSamples: readonly {
  readonly outcome: McpDeliveryHttpOutcome;
  readonly attemptCount: number;
  readonly nowMs: number;
  readonly expiresAtMs: number;
}[] = [
  {
    outcome: {
      kind: "http_response",
      status: 200,
      responseBodyTruncated: true,
    },
    attemptCount: 1,
    nowMs: BASE_NOW_MS,
    expiresAtMs: BASE_NOW_MS + 3_600_000,
  },
  {
    outcome: { kind: "http_response", status: 410 },
    attemptCount: 1,
    nowMs: BASE_NOW_MS,
    expiresAtMs: BASE_NOW_MS + 3_600_000,
  },
  {
    outcome: { kind: "http_response", status: 503 },
    attemptCount: 2,
    nowMs: BASE_NOW_MS,
    expiresAtMs: BASE_NOW_MS + 3_600_000,
  },
  {
    outcome: { kind: "redirect_refused" },
    attemptCount: 1,
    nowMs: BASE_NOW_MS,
    expiresAtMs: BASE_NOW_MS + 3_600_000,
  },
];

function id<A>(value: A): A {
  return value;
}

function compose<A, B, C>(g: (b: B) => C, f: (a: A) => B): (a: A) => C {
  return (a) => g(f(a));
}

function summarizeClassification(c: McpDeliveryClassification): string {
  switch (c._tag) {
    case "sent":
      return "sent";
    case "retry":
      return `retry:${c.reason}`;
    case "dead_letter":
      return `dlq:${c.reason}:${String(c.revokeSubscription)}`;
    default: {
      const unhandled: never = c;
      return unhandled;
    }
  }
}

function withoutEffects(run: () => void): void {
  const fetchSpy = spyOn(globalThis, "fetch");
  const readSpy = spyOn(fs, "readFileSync");
  const writeSpy = spyOn(fs, "writeFileSync");
  const nowSpy = spyOn(Date, "now");
  try {
    run();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(readSpy).not.toHaveBeenCalled();
    expect(writeSpy).not.toHaveBeenCalled();
    expect(nowSpy).not.toHaveBeenCalled();
  } finally {
    fetchSpy.mockRestore();
    readSpy.mockRestore();
    writeSpy.mockRestore();
    nowSpy.mockRestore();
  }
}

test("[control:mcp-category-id-left] left identity preserves replaySubscriptionHistory, serializeMcpEventEnvelope, and classifyMcpDeliveryOutcome without effects", () => {
  withoutEffects(() => {
    for (const sample of historySamples) {
      expect(compose(id, replaySubscriptionHistory)(sample)).toEqual(
        replaySubscriptionHistory(sample),
      );
    }
    for (const sample of envelopeSamples) {
      expect(compose(id, serializeMcpEventEnvelope)(sample)).toEqual(
        serializeMcpEventEnvelope(sample),
      );
    }
    for (const sample of outcomeSamples) {
      expect(compose(id, classifyMcpDeliveryOutcome)(sample)).toEqual(
        classifyMcpDeliveryOutcome(sample),
      );
    }
  });
});

test("[control:mcp-category-id-right] right identity preserves replaySubscriptionHistory, serializeMcpEventEnvelope, and classifyMcpDeliveryOutcome without effects", () => {
  withoutEffects(() => {
    for (const sample of historySamples) {
      expect(
        compose(replaySubscriptionHistory, id<SubscriptionHistory>)(sample),
      ).toEqual(replaySubscriptionHistory(sample));
    }
    for (const sample of envelopeSamples) {
      expect(
        compose(serializeMcpEventEnvelope, id<McpEventEnvelopeInput>)(sample),
      ).toEqual(serializeMcpEventEnvelope(sample));
    }
    for (const sample of outcomeSamples) {
      expect(
        compose(classifyMcpDeliveryOutcome, id<typeof sample>)(sample),
      ).toEqual(classifyMcpDeliveryOutcome(sample));
    }
  });
});

test("[control:mcp-category-assoc] regrouping preserves replaySubscriptionHistory, serializeMcpEventEnvelope, and classifyMcpDeliveryOutcome chains without effects", () => {
  withoutEffects(() => {
    const f = replaySubscriptionHistory;
    for (const sample of historySamples) {
      expect(compose(compose(f, f), f)(sample)).toEqual(
        compose(f, compose(f, f))(sample),
      );
    }

    const bytesOf = (s: ReturnType<typeof serializeMcpEventEnvelope>) =>
      s.byteLength;
    const fitsCap = (bytes: number) => bytes <= MCP_EVENT_MAX_PAYLOAD_BYTES;
    for (const sample of envelopeSamples) {
      const left = compose(
        compose(fitsCap, bytesOf),
        serializeMcpEventEnvelope,
      )(sample);
      const right = compose(
        fitsCap,
        compose(bytesOf, serializeMcpEventEnvelope),
      )(sample);
      expect(left).toBe(true);
      expect(left).toEqual(right);
    }

    const isTerminal = (summary: string) => !summary.startsWith("retry:");
    for (const sample of outcomeSamples) {
      const left = compose(
        compose(isTerminal, summarizeClassification),
        classifyMcpDeliveryOutcome,
      )(sample);
      const right = compose(
        isTerminal,
        compose(summarizeClassification, classifyMcpDeliveryOutcome),
      )(sample);
      expect(left).toEqual(right);
    }
  });
});

test("[control:event-catalog] the eight events describe the available filters and delivered IDs in both modes", () => {
  const sample = envelopeSamples[0];
  if (!sample) throw new Error("missing message sample");
  for (const payloadMode of ["pointer", "full"] as const) {
    const events = listMcpEventDefinitions(
      [
        "messages:read",
        "requests:read",
        "handoffs:read",
        "knowledge:read",
        "approvals:read",
      ],
      payloadMode,
    );
    expect(events.map((e) => e.name)).toEqual([
      "message.mentioned",
      "message.created",
      "request.assigned",
      "request.ready",
      "handoff.assigned",
      "knowledge_request.received",
      "knowledge_request.answered",
      "approval.decided",
    ]);
    for (const { name, inputSchema, payloadSchema } of events) {
      const message = name.startsWith("message.");
      expect(inputSchema.additionalProperties).toBe(false);
      expect(Object.keys(inputSchema.properties ?? {}).sort()).toEqual(
        message
          ? ["conversation_id", "roots_only", "thread_root_message_id"]
          : ["conversation_id"],
      );
      const key =
        name === "request.ready"
          ? "requestId"
          : name.startsWith("knowledge_request.")
            ? "knowledgeRequestId"
            : name === "approval.decided"
              ? "approvalId"
              : null;
      if (key === null) continue;
      expect(payloadSchema.properties).toHaveProperty(key);
      const envelope = serializeMcpEventEnvelope({
        ...sample,
        payloadMode,
        name,
        knowledgeRequestId: sample.messageId,
        requestId: sample.messageId,
        approvalId: sample.messageId,
      });
      expect(JSON.parse(envelope.body)).toMatchObject({
        name,
        data: { [key]: sample.messageId },
      });
      expect(envelope.body).not.toContain(
        key === "approvalId" ? "knowledgeRequestId" : "approvalId",
      );
      expect(envelope.body.includes("Hello Dots")).toBe(payloadMode === "full");
    }
  }
});
