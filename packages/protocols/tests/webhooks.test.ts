import { randomBytes, randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  formatSigningSecret,
  parseConnectionId,
  parseWorkspaceId,
} from "@nech/auth";
import {
  createInMemoryReplayStore,
  deriveWebhookIdempotencyKey,
  MAX_WEBHOOK_EVENT_ID_LENGTH,
  signOutboundWebhook,
  signStandardWebhook,
  verifyChatGptWebhook,
  verifyGrokWebhook,
  verifyStandardWebhookHeaders,
  type BoundWebhookTarget,
} from "../src";

function makeTarget(
  provider: "chatgpt" | "grok",
  signingSecret: string,
): BoundWebhookTarget {
  const conn = parseConnectionId(randomUUID());
  const ws = parseWorkspaceId(randomUUID());
  if (!conn.ok || !ws.ok) {
    throw new Error("failed to parse webhook test IDs");
  }
  return {
    provider,
    connectionId: conn.value,
    workspaceId: ws.value,
    signingSecret,
  };
}

describe("packages/protocols signed webhook auth and replay guards", () => {
  const secretSentinel = "whsec_c2VudGluZWxfcHJvdG9jb2xzX3NlY3JldF85OTk=";
  const unprefixedSentinel = "raw-unprefixed-webhook-secret-998877665544";
  const wrongSecret = "whsec_d3Jvbmdfc2VjcmV0X2Zvcl90ZXN0aW5nXzExMTExMQ==";

  test("[control:webhook-auth-chatgpt] [control:secret-redaction-protocols] ChatGPT MCP Events verifies valid signatures and rejects invalid, stale, mismatched, oversized, or empty-secret callbacks without leaking secrets", () => {
    const target = makeTarget("chatgpt", secretSentinel);
    const conversationId = randomUUID();
    const nowSec = 1_760_000_000;
    const eventId = `evt_cgpt_${randomUUID()}`;
    const rawBody = JSON.stringify({
      eventId,
      eventType: "mcp.message.created",
      connectionId: target.connectionId,
      workspaceId: target.workspaceId,
      conversationId,
      text: "Hello from ChatGPT MCP Events",
    });

    const validSig = signStandardWebhook(
      target.signingSecret,
      eventId,
      nowSec,
      rawBody,
    );
    const validHeaders = new Headers({
      "webhook-id": eventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": validSig,
    });

    const ok = verifyChatGptWebhook({
      headers: validHeaders,
      rawBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.eventId).toBe(eventId);
      expect(ok.value.sendInput.conversationId).toBe(conversationId);
      expect(ok.value.sendInput.idempotencyKey).toBe(
        deriveWebhookIdempotencyKey("chatgpt", target.connectionId, eventId),
      );
      const otherTarget = makeTarget("chatgpt", secretSentinel);
      expect(
        deriveWebhookIdempotencyKey(
          "chatgpt",
          otherTarget.connectionId,
          eventId,
        ),
      ).not.toBe(ok.value.sendInput.idempotencyKey);
      const maxLenKey = deriveWebhookIdempotencyKey(
        "chatgpt",
        target.connectionId,
        "e".repeat(MAX_WEBHOOK_EVENT_ID_LENGTH),
      );
      expect(maxLenKey.length).toBeLessThanOrEqual(256);
    }

    const emptySecretTarget = makeTarget("chatgpt", "");
    const emptyPrefixTarget = makeTarget("chatgpt", "whsec_");
    expect(() => signStandardWebhook("", eventId, nowSec, rawBody)).toThrow();
    expect(() =>
      signStandardWebhook("whsec_", eventId, nowSec, rawBody),
    ).toThrow();
    expect(() =>
      signStandardWebhook(
        "whsec_not!valid!base64!characters!!!AAAA",
        eventId,
        nowSec,
        rawBody,
      ),
    ).toThrow();
    expect(
      verifyChatGptWebhook({
        headers: validHeaders,
        rawBody,
        target: emptySecretTarget,
        nowMs: nowSec * 1000,
      }).ok,
    ).toBe(false);
    expect(
      verifyChatGptWebhook({
        headers: validHeaders,
        rawBody,
        target: emptyPrefixTarget,
        nowMs: nowSec * 1000,
      }).ok,
    ).toBe(false);

    const oversizedEventId = "x".repeat(MAX_WEBHOOK_EVENT_ID_LENGTH + 10);
    const oversizedBody = JSON.stringify({
      eventId: oversizedEventId,
      eventType: "mcp.message.created",
      connectionId: target.connectionId,
      workspaceId: target.workspaceId,
      conversationId,
      text: "Oversized eventId",
    });
    const oversizedHeaders = new Headers({
      "webhook-id": oversizedEventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": signStandardWebhook(
        target.signingSecret,
        oversizedEventId,
        nowSec,
        oversizedBody,
      ),
    });
    const oversized = verifyChatGptWebhook({
      headers: oversizedHeaders,
      rawBody: oversizedBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(oversized.ok).toBe(false);
    if (!oversized.ok) {
      expect(oversized.error._tag).toBe("MalformedPayload");
    }

    const badSigHeaders = new Headers({
      "webhook-id": eventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": signStandardWebhook(
        wrongSecret,
        eventId,
        nowSec,
        rawBody,
      ),
    });
    const badSig = verifyChatGptWebhook({
      headers: badSigHeaders,
      rawBody,
      target: { ...target, signingSecret: unprefixedSentinel },
      nowMs: nowSec * 1000,
    });
    expect(badSig.ok).toBe(false);
    if (!badSig.ok) {
      expect(badSig.error._tag).toBe("InvalidSignature");
      expect(badSig.error.reason).not.toContain(unprefixedSentinel);
    }

    const staleTimestamp = nowSec - 601;
    const staleHeaders = new Headers({
      "webhook-id": eventId,
      "webhook-timestamp": String(staleTimestamp),
      "webhook-signature": signStandardWebhook(
        target.signingSecret,
        eventId,
        staleTimestamp,
        rawBody,
      ),
    });
    const stale = verifyChatGptWebhook({
      headers: staleHeaders,
      rawBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.error._tag).toBe("StaleTimestamp");
    }

    const mismatchBody = JSON.stringify({
      eventId,
      eventType: "mcp.message.created",
      connectionId: randomUUID(),
      workspaceId: target.workspaceId,
      conversationId,
      text: "Wrong connection binding",
    });
    const mismatchHeaders = new Headers({
      "webhook-id": eventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": signStandardWebhook(
        target.signingSecret,
        eventId,
        nowSec,
        mismatchBody,
      ),
    });
    const mismatch = verifyChatGptWebhook({
      headers: mismatchHeaders,
      rawBody: mismatchBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.error._tag).toBe("ConnectionMismatch");
    }
  });

  test("[control:webhook-auth-grok] [control:webhook-replay-store] Grok Bot Standard Webhooks enforces HMAC signatures, rotation headers, replay TTLs, and release on retry", async () => {
    const target = makeTarget("grok", secretSentinel);
    const conversationId = randomUUID();
    const nowSec = 1_760_000_000;
    const eventId = `evt_grok_${randomUUID()}`;
    const rawBody = JSON.stringify({
      eventId,
      eventType: "grok.message.received",
      connectionId: target.connectionId,
      workspaceId: target.workspaceId,
      conversationId,
      text: "Hello from Grok Bot",
    });

    const rotatedHeader = `${signStandardWebhook(wrongSecret, eventId, nowSec, rawBody)} ${signStandardWebhook(target.signingSecret, eventId, nowSec, rawBody)}`;
    const headers = new Headers({
      "webhook-id": eventId,
      "webhook-timestamp": String(nowSec),
      "webhook-signature": rotatedHeader,
    });

    const verified = verifyGrokWebhook({
      headers,
      rawBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.value.sendInput.idempotencyKey).toBe(
        deriveWebhookIdempotencyKey("grok", target.connectionId, eventId),
      );
    }

    const replayStore = createInMemoryReplayStore();
    const scope = `grok:${target.workspaceId}:${target.connectionId}`;
    expect(await replayStore.has(scope, eventId, nowSec * 1000)).toBe(false);
    expect(await replayStore.claim(scope, eventId, 600, nowSec * 1000)).toBe(
      "claimed",
    );
    expect(await replayStore.has(scope, eventId, nowSec * 1000 + 500)).toBe(
      true,
    );
    expect(
      await replayStore.claim(scope, eventId, 600, nowSec * 1000 + 1000),
    ).toBe("duplicate");
    await replayStore.release(scope, eventId);
    expect(await replayStore.has(scope, eventId, nowSec * 1000 + 1500)).toBe(
      false,
    );
    expect(
      await replayStore.claim(scope, eventId, 600, nowSec * 1000 + 2000),
    ).toBe("claimed");
    expect(await replayStore.has(scope, eventId, (nowSec + 603) * 1000)).toBe(
      false,
    );
    expect(
      await replayStore.claim(scope, eventId, 600, (nowSec + 603) * 1000),
    ).toBe("claimed");
  });

  test("[control:b09-outbound-signing] signOutboundWebhook emits space-delimited v1 signatures verified by each active key independently", () => {
    const currentKey = randomBytes(32);
    const overlapKey = randomBytes(32);
    const wrongKey = randomBytes(32);
    const deliveryId = randomUUID();
    const webhookId = `dlv_${deliveryId}`;
    const nowSec = 1_760_000_500;
    const rawBody = JSON.stringify({
      type: "message.appended",
      timestamp: "2026-12-07T00:00:00.000Z",
      data: { deliveryId },
    });

    const signed = signOutboundWebhook(
      [currentKey, overlapKey],
      webhookId,
      nowSec,
      rawBody,
    );
    expect(signed["webhook-id"]).toBe(webhookId);
    expect(signed["webhook-timestamp"]).toBe(String(nowSec));
    const sigParts = signed["webhook-signature"].split(" ");
    expect(sigParts.length).toBe(2);
    expect(sigParts[0]?.startsWith("v1,")).toBe(true);
    expect(sigParts[1]?.startsWith("v1,")).toBe(true);
    expect(sigParts[0]).toBe(
      signStandardWebhook(
        formatSigningSecret(currentKey),
        webhookId,
        nowSec,
        rawBody,
      ),
    );
    expect(sigParts[1]).toBe(
      signStandardWebhook(
        formatSigningSecret(overlapKey),
        webhookId,
        nowSec,
        rawBody,
      ),
    );

    const hdrs = new Headers({
      "webhook-id": signed["webhook-id"],
      "webhook-timestamp": signed["webhook-timestamp"],
      "webhook-signature": signed["webhook-signature"],
    });
    const okCurrent = verifyStandardWebhookHeaders(
      hdrs,
      rawBody,
      formatSigningSecret(currentKey),
      nowSec * 1000,
    );
    expect(okCurrent).toEqual({
      ok: true,
      value: { webhookId, timestampSec: nowSec },
    });

    const okOverlap = verifyStandardWebhookHeaders(
      hdrs,
      rawBody,
      formatSigningSecret(overlapKey),
      nowSec * 1000,
    );
    expect(okOverlap).toEqual({
      ok: true,
      value: { webhookId, timestampSec: nowSec },
    });

    const badWrong = verifyStandardWebhookHeaders(
      hdrs,
      rawBody,
      formatSigningSecret(wrongKey),
      nowSec * 1000,
    );
    expect(badWrong.ok).toBe(false);

    expect(() =>
      signOutboundWebhook([randomBytes(8)], webhookId, nowSec, rawBody),
    ).toThrow();
  });
});
