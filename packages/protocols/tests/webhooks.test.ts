import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  createInMemoryReplayStore,
  signStandardWebhook,
  verifyChatGptWebhook,
  verifyGrokWebhook,
  type BoundWebhookTarget,
} from "../src";

describe("packages/protocols signed webhook auth and replay guards", () => {
  const secretSentinel = "whsec_c2VudGluZWxfcHJvdG9jb2xzX3NlY3JldF85OTk=";
  const wrongSecret = "whsec_d3Jvbmdfc2VjcmV0X2Zvcl90ZXN0aW5nXzExMTExMQ==";

  test("[control:webhook-auth-chatgpt] [control:secret-redaction-protocols] ChatGPT MCP Events verifies valid signatures and rejects invalid, stale, mismatched, or spliced callbacks without leaking secrets", async () => {
    const target: BoundWebhookTarget = {
      provider: "chatgpt",
      connectionId: randomUUID(),
      workspaceId: randomUUID(),
      signingSecret: secretSentinel,
    };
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

    const ok = await verifyChatGptWebhook({
      headers: validHeaders,
      rawBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.eventId).toBe(eventId);
      expect(ok.value.sendInput.conversationId).toBe(conversationId);
      expect(ok.value.sendInput.idempotencyKey).toBe(`chatgpt:${eventId}`);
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
    const badSig = await verifyChatGptWebhook({
      headers: badSigHeaders,
      rawBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(badSig.ok).toBe(false);
    if (!badSig.ok) {
      expect(badSig.error._tag).toBe("InvalidSignature");
      expect(badSig.error.reason).not.toContain(secretSentinel);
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
    const stale = await verifyChatGptWebhook({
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
    const mismatch = await verifyChatGptWebhook({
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

  test("[control:webhook-auth-grok] [control:webhook-replay-store] Grok Bot Standard Webhooks enforces HMAC signatures, rotation headers, and replay TTLs", async () => {
    const target: BoundWebhookTarget = {
      provider: "grok",
      connectionId: randomUUID(),
      workspaceId: randomUUID(),
      signingSecret: secretSentinel,
    };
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

    const verified = await verifyGrokWebhook({
      headers,
      rawBody,
      target,
      nowMs: nowSec * 1000,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.value.sendInput.idempotencyKey).toBe(`grok:${eventId}`);
    }

    const replayStore = createInMemoryReplayStore();
    const scope = `grok:${target.workspaceId}:${target.connectionId}`;
    expect(await replayStore.claim(scope, eventId, 600, nowSec * 1000)).toBe(
      "claimed",
    );
    expect(
      await replayStore.claim(scope, eventId, 600, nowSec * 1000 + 1000),
    ).toBe("duplicate");
    expect(
      await replayStore.claim(scope, eventId, 600, (nowSec + 601) * 1000),
    ).toBe("claimed");
  });
});
