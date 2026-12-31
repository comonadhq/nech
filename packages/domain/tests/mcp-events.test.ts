import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import {
  MCP_EVENT_DEFAULT_TTL_MS,
  MCP_EVENT_MAX_PAYLOAD_BYTES,
  MCP_EVENT_MAX_TTL_MS,
  MCP_EVENT_MIN_TTL_MS,
  MCP_EVENT_SECRET_OVERLAP_MS,
  MCP_EVENT_SUBSCRIPTION_CAP,
  classifyMcpDeliveryOutcome,
  computeMcpRefreshBeforeMs,
  deriveMcpEventSubscriptionId,
  listMcpEventDefinitions,
  normalizeMcpEventTtlMs,
  parseMcpEventSubscribeParams,
  parseMcpEventUnsubscribeParams,
  parseSetSigningSecretCommand,
  parseStandardWebhookSecret,
  planMcpSubscription,
  replaySubscriptionHistory,
  resolveMcpEventPayloadMode,
  selectMcpSigningSecretSlots,
  serializeMcpEventEnvelope,
  type SubscriptionAction,
  type SubscriptionState,
} from "../src";

function makeWhsec(byteCount: number, fill = 0x42): string {
  const bytes = new Uint8Array(byteCount);
  bytes.fill(fill);
  return `whsec_${Buffer.from(bytes).toString("base64")}`;
}

function lcg(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state;
  };
}

describe("MCP Events domain rules", () => {
  test("[control:mcp-events-subscription] enforces verification, finite TTL, 32-row cap, overlap rotation, and generation-fenced 410 across random action orders", () => {
    const validTtlCases: readonly [unknown, number][] = [
      [undefined, MCP_EVENT_DEFAULT_TTL_MS],
      [null, MCP_EVENT_DEFAULT_TTL_MS],
      [1, MCP_EVENT_MIN_TTL_MS],
      [MCP_EVENT_MIN_TTL_MS, MCP_EVENT_MIN_TTL_MS],
      [3_600_000, 3_600_000],
      [MCP_EVENT_MAX_TTL_MS * 10, MCP_EVENT_MAX_TTL_MS],
    ];
    for (const [input, expected] of validTtlCases) {
      const parsed = normalizeMcpEventTtlMs(input);
      expect(parsed.ok).toBe(true);
      if (parsed.ok) {
        expect(parsed.value).toBe(expected);
        const nowMs = 1_700_000_000_000;
        const refreshBeforeMs = computeMcpRefreshBeforeMs(nowMs, parsed.value);
        expect(refreshBeforeMs).toBeGreaterThan(nowMs);
        expect(refreshBeforeMs).toBeLessThan(nowMs + parsed.value);
      }
    }
    for (const bad of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "60000",
    ]) {
      expect(normalizeMcpEventTtlMs(bad).ok).toBe(false);
    }

    const baseNow = 1_700_000_000_000;
    let state: SubscriptionState = { subscriptions: [], nowMs: baseNow };

    const unverified = planMcpSubscription({
      state,
      action: {
        _tag: "subscribe",
        id: "sub_00000000000000000000000000000001",
        ownerKey: "owner_a",
        verified: false,
        secretSha256: "sha_a",
        ttlMs: MCP_EVENT_MIN_TTL_MS,
        nowMs: baseNow,
      },
    });
    expect(unverified.ok).toBe(false);
    expect(unverified.state.subscriptions.length).toBe(0);

    for (let i = 0; i < MCP_EVENT_SUBSCRIPTION_CAP; i += 1) {
      const decision = planMcpSubscription({
        state,
        action: {
          _tag: "subscribe",
          id: `sub_${String(i).padStart(32, "0")}`,
          ownerKey: "owner_a",
          verified: true,
          secretSha256: `sha_${i}`,
          ttlMs: 3_600_000,
          nowMs: baseNow + i,
        },
      });
      expect(decision.ok).toBe(true);
      state = decision.state;
    }

    const overCap = planMcpSubscription({
      state,
      action: {
        _tag: "subscribe",
        id: "sub_ffffffffffffffffffffffffffffffff",
        ownerKey: "owner_a",
        verified: true,
        secretSha256: "sha_extra",
        ttlMs: 3_600_000,
        nowMs: baseNow + 100,
      },
    });
    expect(overCap.ok).toBe(false);
    if (!overCap.ok) {
      expect(overCap.reason).toBe("cap_reached");
    }

    const sameSecretRefresh = planMcpSubscription({
      state,
      action: {
        _tag: "subscribe",
        id: `sub_${"0".padStart(32, "0")}`,
        ownerKey: "owner_a",
        verified: true,
        secretSha256: "sha_0",
        ttlMs: 3_600_000,
        nowMs: baseNow + 200,
      },
    });
    expect(sameSecretRefresh.ok).toBe(true);
    if (sameSecretRefresh.ok) {
      expect(sameSecretRefresh.generation).toBe(2);
      expect(sameSecretRefresh.rotatedOverlap).toBe(false);
    }
    state = sameSecretRefresh.state;
    const sub0AfterSame = state.subscriptions.find(
      (s) => s.id === `sub_${"0".padStart(32, "0")}`,
    );
    expect(sub0AfterSame?.prevSecretSha256).toBeNull();

    const newSecretRefresh = planMcpSubscription({
      state,
      action: {
        _tag: "subscribe",
        id: `sub_${"0".padStart(32, "0")}`,
        ownerKey: "owner_a",
        verified: true,
        secretSha256: "sha_0_v2",
        ttlMs: 3_600_000,
        nowMs: baseNow + 300,
      },
    });
    expect(newSecretRefresh.ok).toBe(true);
    if (newSecretRefresh.ok) {
      expect(newSecretRefresh.generation).toBe(3);
      expect(newSecretRefresh.rotatedOverlap).toBe(true);
    }
    state = newSecretRefresh.state;
    const sub0AfterRotate = state.subscriptions.find(
      (s) => s.id === `sub_${"0".padStart(32, "0")}`,
    );
    expect(sub0AfterRotate?.prevSecretSha256).toBe("sha_0");
    expect(sub0AfterRotate?.overlapUntilMs).toBe(
      baseNow + 300 + MCP_EVENT_SECRET_OVERLAP_MS,
    );

    const staleGen410 = planMcpSubscription({
      state,
      action: {
        _tag: "revoke_410",
        id: `sub_${"0".padStart(32, "0")}`,
        leaseToken: "lease-1",
        expectedLeaseToken: "lease-1",
        generation: 2,
        nowMs: baseNow + 350,
      },
    });
    expect(staleGen410.ok).toBe(false);
    if (!staleGen410.ok) {
      expect(staleGen410.reason).toBe("stale_generation");
    }

    const staleLease410 = planMcpSubscription({
      state,
      action: {
        _tag: "revoke_410",
        id: `sub_${"0".padStart(32, "0")}`,
        leaseToken: "lease-old",
        expectedLeaseToken: "lease-current",
        generation: 3,
        nowMs: baseNow + 360,
      },
    });
    expect(staleLease410.ok).toBe(false);
    if (!staleLease410.ok) {
      expect(staleLease410.reason).toBe("stale_lease");
    }

    const matching410 = planMcpSubscription({
      state,
      action: {
        _tag: "revoke_410",
        id: `sub_${"0".padStart(32, "0")}`,
        leaseToken: "lease-current",
        expectedLeaseToken: "lease-current",
        generation: 3,
        nowMs: baseNow + 370,
      },
    });
    expect(matching410.ok).toBe(true);
    expect(
      matching410.state.subscriptions.find(
        (s) => s.id === `sub_${"0".padStart(32, "0")}`,
      )?.revoked,
    ).toBe(true);

    const rand = lcg(20261218);
    let fuzzState: SubscriptionState = { subscriptions: [], nowMs: baseNow };
    const actions: SubscriptionAction[] = [];
    for (let step = 0; step < 250; step += 1) {
      const nowMs = baseNow + step * 60_000;
      const pick = rand() % 5;
      const id = `sub_${String(rand() % 40).padStart(32, "0")}`;
      const ownerKey = rand() % 2 === 0 ? "owner_1" : "owner_2";
      let action: SubscriptionAction;
      if (pick === 0 || pick === 1) {
        action = {
          _tag: "subscribe",
          id,
          ownerKey,
          verified: rand() % 5 !== 0,
          secretSha256: `sha_${rand() % 3}`,
          ttlMs: MCP_EVENT_MIN_TTL_MS + (rand() % 600_000),
          nowMs,
        };
      } else if (pick === 2) {
        action = { _tag: "unsubscribe", id, ownerKey, nowMs };
      } else if (pick === 3) {
        action = {
          _tag: "revoke_410",
          id,
          leaseToken: "L1",
          expectedLeaseToken: rand() % 2 === 0 ? "L1" : "L2",
          generation: 1 + (rand() % 4),
          nowMs,
        };
      } else {
        action = { _tag: "tick", nowMs };
      }
      actions.push(action);
      const decision = planMcpSubscription({ state: fuzzState, action });
      fuzzState = decision.state;
      for (const owner of ["owner_1", "owner_2"]) {
        const activeCount = fuzzState.subscriptions.filter(
          (s) =>
            s.ownerKey === owner &&
            !s.revoked &&
            s.expiresAtMs > fuzzState.nowMs,
        ).length;
        expect(activeCount).toBeLessThanOrEqual(MCP_EVENT_SUBSCRIPTION_CAP);
      }
    }
    const replayed = replaySubscriptionHistory({
      state: { subscriptions: [], nowMs: baseNow },
      actions,
    });
    expect(replayed.state).toEqual(fuzzState);
  });

  test("[control:mcp-events-delivery] enforces 256 KiB UTF-8 truncation, pointer-only stripping, and HTTP outcome classification", () => {
    const baseInput = {
      eventId: "evt_00000000-0000-4000-8000-000000000001",
      name: "message.mentioned" as const,
      timestamp: "2026-12-18T10:00:00.000Z",
      workspaceId: "00000000-0000-4000-8000-000000000010",
      conversationId: "00000000-0000-4000-8000-000000000020",
      messageId: "00000000-0000-4000-8000-000000000030",
      sequence: "42",
      threadRootMessageId: null,
      authorParticipantId: "00000000-0000-4000-8000-000000000040",
      createdAt: "2026-12-18T10:00:00.000Z",
    };

    const pointerEnvelope = serializeMcpEventEnvelope({
      ...baseInput,
      payloadMode: "pointer",
      text: "TOP SECRET MESSAGE BODY THAT MUST NEVER LEAK",
    });
    expect(pointerEnvelope.truncated).toBe(false);
    expect(pointerEnvelope.body).not.toContain("TOP SECRET");
    const pointerJson: unknown = JSON.parse(pointerEnvelope.body);
    expect(pointerJson).toMatchObject({
      eventId: baseInput.eventId,
      name: "message.mentioned",
      cursor: null,
      data: { pointerOnly: true, messageId: baseInput.messageId },
    });

    const largeText = "🚀".repeat(80_000);
    const truncatedEnvelope = serializeMcpEventEnvelope({
      ...baseInput,
      payloadMode: "full",
      text: largeText,
    });
    expect(truncatedEnvelope.truncated).toBe(true);
    expect(truncatedEnvelope.byteLength).toBeLessThanOrEqual(
      MCP_EVENT_MAX_PAYLOAD_BYTES,
    );
    expect(truncatedEnvelope.body.isWellFormed()).toBe(true);
    const truncatedJson: unknown = JSON.parse(truncatedEnvelope.body);
    expect(truncatedJson).toMatchObject({
      eventId: baseInput.eventId,
      data: { truncated: true },
    });

    const nowMs = 1_700_000_000_000;
    const expiresAtMs = nowMs + 86_400_000;
    expect(
      classifyMcpDeliveryOutcome({
        outcome: {
          kind: "http_response",
          status: 200,
          responseBodyTruncated: true,
        },
        attemptCount: 1,
        nowMs,
        expiresAtMs,
      }),
    ).toEqual({ _tag: "sent" });

    expect(
      classifyMcpDeliveryOutcome({
        outcome: { kind: "http_response", status: 410 },
        attemptCount: 1,
        nowMs,
        expiresAtMs,
      }),
    ).toEqual({
      _tag: "dead_letter",
      reason: "subscription_gone",
      revokeSubscription: true,
    });

    for (const status of [400, 401, 403, 404, 413, 422]) {
      expect(
        classifyMcpDeliveryOutcome({
          outcome: { kind: "http_response", status },
          attemptCount: 1,
          nowMs,
          expiresAtMs,
        }),
      ).toEqual({
        _tag: "dead_letter",
        reason: `http_${status}`,
        revokeSubscription: false,
      });
    }

    expect(
      classifyMcpDeliveryOutcome({
        outcome: { kind: "redirect_refused" },
        attemptCount: 1,
        nowMs,
        expiresAtMs,
      }),
    ).toEqual({
      _tag: "dead_letter",
      reason: "redirect_refused",
      revokeSubscription: false,
    });

    expect(
      classifyMcpDeliveryOutcome({
        outcome: { kind: "destination_rejected" },
        attemptCount: 1,
        nowMs,
        expiresAtMs,
      }),
    ).toEqual({
      _tag: "dead_letter",
      reason: "destination_rejected",
      revokeSubscription: false,
    });

    for (const status of [408, 429, 500, 503]) {
      const res = classifyMcpDeliveryOutcome({
        outcome: { kind: "http_response", status },
        attemptCount: 1,
        nowMs,
        expiresAtMs,
      });
      expect(res._tag).toBe("retry");
    }

    const eighthFail = classifyMcpDeliveryOutcome({
      outcome: { kind: "http_response", status: 503 },
      attemptCount: 8,
      nowMs,
      expiresAtMs,
    });
    expect(eighthFail).toEqual({
      _tag: "dead_letter",
      reason: "http_503",
      revokeSubscription: false,
    });
  });

  test("[control:mcp-events-egress] validates whsec_ bounds, overlap signing slots, subscribe/unsubscribe params, and pointer schemas", () => {
    expect(parseStandardWebhookSecret(makeWhsec(23)).ok).toBe(false);
    expect(parseStandardWebhookSecret(makeWhsec(24)).ok).toBe(true);
    expect(parseStandardWebhookSecret(makeWhsec(64)).ok).toBe(true);
    expect(parseStandardWebhookSecret(makeWhsec(65)).ok).toBe(false);
    expect(parseStandardWebhookSecret("plain-secret-without-prefix").ok).toBe(
      false,
    );
    expect(parseStandardWebhookSecret("whsec_not*valid!base64").ok).toBe(false);

    const connId = "00000000-0000-4000-8000-000000000099";
    const validOutbound = Effect.runSync(
      parseSetSigningSecretCommand({
        connectionId: connId,
        purpose: "outbound_sign",
        secret: makeWhsec(32),
      }),
    );
    expect(validOutbound.purpose).toBe("outbound_sign");
    if (validOutbound.purpose === "outbound_sign") {
      expect(validOutbound.secret).toBe(makeWhsec(32));
    }

    const badOutbound = Effect.runSyncExit(
      parseSetSigningSecretCommand({
        connectionId: connId,
        purpose: "outbound_sign",
        secret: "should-not-accept-plain-secret",
      }),
    );
    expect(badOutbound._tag).toBe("Failure");

    const cur = new Uint8Array([1, 2, 3]);
    const prev = new Uint8Array([4, 5, 6]);
    expect(
      selectMcpSigningSecretSlots({
        currentSecret: cur,
        prevSecret: prev,
        overlapUntilMs: 2_000,
        nowMs: 1_999,
      }),
    ).toEqual([cur, prev]);
    expect(
      selectMcpSigningSecretSlots({
        currentSecret: cur,
        prevSecret: prev,
        overlapUntilMs: 2_000,
        nowMs: 2_000,
      }),
    ).toEqual([cur]);

    const parsedSub = parseMcpEventSubscribeParams({
      name: "message.mentioned",
      arguments: {
        conversation_id: "00000000-0000-4000-8000-000000000020",
      },
      delivery: {
        mode: "webhook",
        url: "https://hooks.openai.com/mcp-events/callback",
        secret: makeWhsec(32),
      },
      ttlMs: 3_600_000,
    });
    expect(parsedSub.ok).toBe(true);
    if (parsedSub.ok) {
      const id1 = deriveMcpEventSubscriptionId({
        workspaceId: "ws1",
        ownerKey: "owner1",
        canonicalUrl: parsedSub.value.destination.canonicalUrl,
        name: parsedSub.value.name,
        canonicalArgumentsJson: parsedSub.value.canonicalArgumentsJson,
      });
      expect(id1.startsWith("sub_")).toBe(true);
      expect(id1.length).toBe(36);
    }

    const parsedUnsubIdentity = parseMcpEventUnsubscribeParams({
      name: "message.mentioned",
      arguments: {
        conversation_id: "00000000-0000-4000-8000-000000000020",
      },
      delivery: {
        mode: "webhook",
        url: "https://hooks.openai.com/mcp-events/callback",
      },
    });
    expect(parsedUnsubIdentity.ok).toBe(true);
    if (parsedUnsubIdentity.ok) {
      expect(parsedUnsubIdentity.value.kind).toBe("by_identity");
    }

    const parsedUnsubId = parseMcpEventUnsubscribeParams({
      id: "sub_0123456789abcdef0123456789abcdef",
    });
    expect(parsedUnsubId.ok).toBe(true);
    if (parsedUnsubId.ok) {
      expect(parsedUnsubId.value.kind).toBe("by_id");
    }

    expect(
      resolveMcpEventPayloadMode({
        principalKind: "external-contact",
        connectionPayloadMode: "full",
      }),
    ).toBe("pointer");
    expect(
      resolveMcpEventPayloadMode({
        principalKind: "machine",
        connectionPayloadMode: "pointer",
      }),
    ).toBe("pointer");
    expect(resolveMcpEventPayloadMode({ principalKind: "human" })).toBe("full");

    const pointerCatalog = listMcpEventDefinitions(
      ["messages:read"],
      "pointer",
    );
    expect(pointerCatalog.map((item) => item.name)).toEqual([
      "message.mentioned",
      "message.created",
    ]);
    for (const item of pointerCatalog) {
      expect(item.delivery).toEqual(["webhook"]);
      expect(JSON.stringify(item.payloadSchema)).not.toContain('"text"');
      expect(JSON.stringify(item.payloadSchema)).toContain('"pointerOnly"');
    }

    const fullCatalog = listMcpEventDefinitions(
      ["messages:read", "requests:read", "handoffs:read"],
      "full",
    );
    expect(fullCatalog.length).toBe(5);
    for (const item of fullCatalog) {
      expect(JSON.stringify(item.payloadSchema)).toContain('"truncated"');
    }
  });
});

test("[control:event-thread-identity] message filters keep old identities and round-trip through unsubscribe", () => {
  const conversation_id = "00000000-0000-4000-8000-000000000020";
  const thread_root_message_id = "00000000-0000-4000-8000-000000000021";
  const delivery = {
    mode: "webhook",
    url: "https://example.com/event",
    secret: makeWhsec(32),
  };
  for (const name of ["message.created", "message.mentioned"] as const) {
    for (const [args, canonical] of [
      [{}, {}],
      [{ roots_only: false }, {}],
      [{ conversation_id }, { conversation_id }],
      [{ conversation_id, roots_only: false }, { conversation_id }],
      [{ roots_only: true }, { roots_only: true }],
      [
        { thread_root_message_id, conversation_id, roots_only: false },
        { conversation_id, thread_root_message_id },
      ],
    ] as const) {
      const params = { name, arguments: args, delivery };
      const canonicalArgumentsJson = JSON.stringify(canonical);
      expect(parseMcpEventSubscribeParams(params)).toMatchObject({
        ok: true,
        value: { canonicalArgumentsJson },
      });
      expect(parseMcpEventUnsubscribeParams(params)).toMatchObject({
        ok: true,
        value: { canonicalArgumentsJson },
      });
      if (
        name === "message.created" &&
        !("thread_root_message_id" in canonical) &&
        !("roots_only" in canonical)
      ) {
        expect(
          deriveMcpEventSubscriptionId({
            workspaceId: "ws1",
            ownerKey: "owner1",
            canonicalUrl: delivery.url,
            name,
            canonicalArgumentsJson,
          }),
        ).toBe(
          "conversation_id" in canonical
            ? "sub_d632e38f0bc99097537f53816e74962e"
            : "sub_7c5a78c8b4ad36df7a53e8bd620a90d8",
        );
      }
    }
    for (const args of [
      { thread_root_message_id },
      { conversation_id, thread_root_message_id, roots_only: true },
      { conversation_id, thread_root_message_id: "bad" },
      { roots_only: 1 },
      { roots_only: null },
      { root: true },
    ]) {
      const params = { name, arguments: args, delivery };
      expect(parseMcpEventSubscribeParams(params).ok).toBe(false);
      expect(parseMcpEventUnsubscribeParams(params).ok).toBe(false);
    }
  }
  for (const name of [
    "knowledge_request.received",
    "knowledge_request.answered",
    "approval.decided",
    "request.assigned",
    "handoff.assigned",
  ]) {
    expect(
      parseMcpEventSubscribeParams({
        name,
        delivery,
        arguments: { conversation_id },
      }).ok,
    ).toBe(true);
    for (const args of [
      { roots_only: false },
      { roots_only: true },
      { conversation_id, thread_root_message_id },
    ]) {
      expect(
        parseMcpEventSubscribeParams({ name, delivery, arguments: args }).ok,
      ).toBe(false);
    }
  }
});
