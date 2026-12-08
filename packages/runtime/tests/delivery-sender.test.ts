import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import * as https from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createSecretCipher,
  parseConnectionId,
  parseConnectionSecretId,
  parseDeliveryId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type SecretCipher,
} from "@nech/auth";
import { classifyAttemptOutcome } from "@nech/domain";
import { Effect } from "effect";
import {
  makeOutboundWebhookSender,
  type OutboundWebhookSigner,
} from "../src/delivery-sender";
import {
  deliverToStoredDestination,
  EgressDnsError,
  RedirectRefused,
} from "../src/egress";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

const testSigner: OutboundWebhookSigner = (
  keys,
  webhookId,
  timestampSec,
  rawBody,
) => ({
  "webhook-id": webhookId,
  "webhook-timestamp": String(timestampSec),
  "webhook-signature": keys
    .map(
      (key) =>
        `v1,${createHmac("sha256", key).update(`${webhookId}.${timestampSec}.${rawBody}`, "utf8").digest("base64")}`,
    )
    .join(" "),
});

describe("packages/runtime outbound webhook sender", () => {
  let certDir = "";
  let caPem = "";
  let server: https.Server;
  let port = 0;
  let lastHeaders: Readonly<Record<string, string | string[] | undefined>> = {};
  let lastBody = "";
  let nextStatus = 200;

  beforeAll(async () => {
    certDir = mkdtempSync(join(tmpdir(), "nech-sender-tls-"));
    const proc = Bun.spawnSync([
      "openssl",
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-keyout",
      join(certDir, "key.pem"),
      "-out",
      join(certDir, "cert.pem"),
      "-days",
      "1",
      "-nodes",
      "-subj",
      "/CN=localhost",
      "-addext",
      "subjectAltName=DNS:localhost,IP:127.0.0.1",
    ]);
    if (proc.exitCode !== 0) {
      throw new Error(`openssl failed: ${proc.stderr.toString()}`);
    }
    caPem = readFileSync(join(certDir, "cert.pem"), "utf8");
    const keyPem = readFileSync(join(certDir, "key.pem"), "utf8");

    server = https.createServer({ key: keyPem, cert: caPem }, (req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        lastHeaders = req.headers;
        lastBody = Buffer.concat(chunks).toString("utf8");
        if (nextStatus === 302) {
          res.writeHead(302, { location: "https://localhost/elsewhere" });
          res.end();
          return;
        }
        res.writeHead(nextStatus, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
    });

    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        if (addr !== null && typeof addr === "object") {
          port = addr.port;
        }
        resolve();
      });
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (certDir !== "") {
      rmSync(certDir, { recursive: true, force: true });
    }
  });

  test("[control:b09-egress-dns-split] [control:b09-worker-redaction] signs dual-key webhooks over local TLS, maps 503/DNS/redirect/unreadable secrets, and leaks zero key material", async () => {
    const k1 = randomBytes(32).toString("base64");
    const k2 = randomBytes(32).toString("base64");
    const ring = parseSecretKeyRing({
      NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
    });
    if (!ring.ok) throw new Error(ring.error.reason);
    const cipher: SecretCipher = createSecretCipher(ring.value);

    const wsId = must(parseWorkspaceId(randomUUID()));
    const connId = must(parseConnectionId(randomUUID()));
    const deliveryId = must(parseDeliveryId(randomUUID()));
    const s1 = must(parseConnectionSecretId(randomUUID()));
    const s2 = must(parseConnectionSecretId(randomUUID()));
    const rawKey1 = randomBytes(32);
    const rawKey2 = randomBytes(32);

    const sealed1 = cipher.seal(rawKey1, {
      workspaceId: wsId,
      connectionId: connId,
      purpose: "outbound_sign",
      secretId: s1,
      keyId: "k1",
    });
    const sealed2 = cipher.seal(rawKey2, {
      workspaceId: wsId,
      connectionId: connId,
      purpose: "outbound_sign",
      secretId: s2,
      keyId: "k1",
    });
    if (!sealed1.ok || !sealed2.ok) throw new Error("seal failed");

    const warnings: string[] = [];
    const sender = makeOutboundWebhookSender({
      cipher,
      sign: testSigner,
      nowMs: () => 1_760_001_000_000,
      egressOptions: {
        allowLoopback: true,
        ca: caPem,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      },
      onWarning: (msg) => warnings.push(msg),
    });

    const destinationUrl = `https://localhost:${String(port)}/hook?token=secret_query_sentinel`;
    const body = '{"type":"message.appended"}';

    nextStatus = 200;
    const okOutcome = await Effect.runPromise(
      sender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [
          { secretId: s1, version: 2, ...sealed1.value },
          { secretId: s2, version: 1, ...sealed2.value },
        ],
        rawBody: body,
      }),
    );
    expect(okOutcome).toEqual({ _tag: "HttpResponse", status: 200 });
    expect(classifyAttemptOutcome(okOutcome)).toEqual({
      kind: "sent",
      httpStatus: 200,
    });
    expect(lastBody).toBe(body);
    expect(lastHeaders["webhook-id"]).toBe(`dlv_${deliveryId}`);
    expect(lastHeaders["webhook-timestamp"]).toBe("1760001000");
    expect(String(lastHeaders["webhook-signature"]).split(" ").length).toBe(2);

    nextStatus = 503;
    const transientOutcome = await Effect.runPromise(
      sender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
      }),
    );
    expect(classifyAttemptOutcome(transientOutcome)).toEqual({
      kind: "transient",
      code: "HTTP_5XX",
      httpStatus: 503,
    });

    nextStatus = 302;
    const redirectOutcome = await Effect.runPromise(
      sender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
      }),
    );
    expect(redirectOutcome).toEqual({ _tag: "RedirectRefused", status: 302 });
    expect(classifyAttemptOutcome(redirectOutcome)).toEqual({
      kind: "terminal",
      code: "REDIRECT_REFUSED",
      httpStatus: 302,
    });

    const missingOutcome = await Effect.runPromise(
      sender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [],
        rawBody: body,
      }),
    );
    expect(missingOutcome).toEqual({ _tag: "MissingSigningSecret" });

    const badAuthTag = Buffer.from(sealed1.value.authTag);
    const firstByte = badAuthTag[0] ?? 0;
    badAuthTag[0] = firstByte ^ 0xff;
    const unreadableOutcome = await Effect.runPromise(
      sender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [
          { secretId: s1, version: 2, ...sealed1.value, authTag: badAuthTag },
        ],
        rawBody: body,
      }),
    );
    expect(unreadableOutcome).toEqual({ _tag: "SecretUnreadable" });
    expect(warnings.length).toBe(1);
    expect(warnings[0]).not.toContain("secret_query_sentinel");
    expect(warnings[0]).not.toContain(k1);
    expect(warnings[0]).not.toContain(rawKey1.toString("base64"));

    const retiredKey = randomBytes(32).toString("base64");
    const retiredRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `k_retired:${retiredKey}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k_retired",
    });
    if (!retiredRing.ok) throw new Error(retiredRing.error.reason);
    const retiredCipher: SecretCipher = createSecretCipher(retiredRing.value);
    const sealedRetired = retiredCipher.seal(randomBytes(32), {
      workspaceId: wsId,
      connectionId: connId,
      purpose: "outbound_sign",
      secretId: s1,
      keyId: "k_retired",
    });
    if (!sealedRetired.ok) throw new Error("retired seal failed");

    nextStatus = 200;
    const partialRingOutcome = await Effect.runPromise(
      sender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [
          { secretId: s1, version: 2, ...sealedRetired.value },
          { secretId: s2, version: 1, ...sealed2.value },
        ],
        rawBody: body,
      }),
    );
    expect(partialRingOutcome).toEqual({ _tag: "HttpResponse", status: 200 });
    expect(String(lastHeaders["webhook-signature"]).split(" ").length).toBe(1);
    expect(warnings.length).toBe(2);
    expect(warnings[1]).not.toContain(retiredKey);

    const dnsSender = makeOutboundWebhookSender({
      cipher,
      sign: testSigner,
      deliver: () => Effect.fail(new EgressDnsError({ phase: "lookup" })),
    });
    const dnsOutcome = await Effect.runPromise(
      dnsSender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
      }),
    );
    expect(dnsOutcome).toEqual({ _tag: "DnsFailure", phase: "lookup" });
    expect(classifyAttemptOutcome(dnsOutcome)).toEqual({
      kind: "transient",
      code: "DNS_FAILURE",
      httpStatus: null,
    });

    const redirectInjected = makeOutboundWebhookSender({
      cipher,
      sign: testSigner,
      deliver: () => Effect.fail(new RedirectRefused({ status: 301 })),
    });
    expect(
      await Effect.runPromise(
        redirectInjected.send({
          workspaceId: wsId,
          connectionId: connId,
          deliveryId,
          destinationUrl,
          envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
          rawBody: body,
        }),
      ),
    ).toEqual({ _tag: "RedirectRefused", status: 301 });

    let budgetClock = 1_760_002_000_000;
    const exhaustedAfterDnsSender = makeOutboundWebhookSender({
      cipher,
      sign: testSigner,
      nowMs: () => budgetClock,
      egressOptions: {
        allowLoopback: true,
        ca: caPem,
        lookup: async () => {
          budgetClock += 1_500;
          return [{ address: "127.0.0.1", family: 4 }];
        },
      },
    });
    const budgetExhausted = await Effect.runPromise(
      exhaustedAfterDnsSender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
        timeoutMs: 1_000,
      }),
    );
    expect(budgetExhausted).toEqual({ _tag: "Timeout", phase: "total" });

    const observedEgressOptions: Array<{
      readonly timeoutMs?: number | undefined;
      readonly socketTimeoutMs?: number | undefined;
      readonly totalTimeoutMs?: number | undefined;
    }> = [];
    const clampedSender = makeOutboundWebhookSender({
      cipher,
      sign: testSigner,
      nowMs: () => 52_000,
      deliver: (_url, _req, opts) =>
        Effect.sync(() => {
          observedEgressOptions.push({
            timeoutMs: opts?.timeoutMs,
            socketTimeoutMs: opts?.socketTimeoutMs,
            totalTimeoutMs: opts?.totalTimeoutMs,
          });
          return { status: 200, headers: {}, body: Buffer.from("ok") };
        }),
    });
    const clampedRes = await Effect.runPromise(
      clampedSender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
        timeoutMs: 1_200,
      }),
    );
    expect(clampedRes).toEqual({ _tag: "HttpResponse", status: 200 });
    expect(observedEgressOptions).toEqual([
      { timeoutMs: 1_200, socketTimeoutMs: 1_200, totalTimeoutMs: 1_200 },
    ]);

    let signClock = 52_800;
    let dnsCallsAfterSlowSign = 0;
    const slowSignSender = makeOutboundWebhookSender({
      cipher,
      sign: (keys, webhookId, timestampSec, rawBody) => {
        signClock += 2_400;
        return testSigner(keys, webhookId, timestampSec, rawBody);
      },
      nowMs: () => signClock,
      egressOptions: {
        allowLoopback: true,
        ca: caPem,
        lookup: async () => {
          dnsCallsAfterSlowSign += 1;
          return [{ address: "127.0.0.1", family: 4 }];
        },
      },
    });
    const slowSignOutcome = await Effect.runPromise(
      slowSignSender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
        timeoutMs: 200,
        deadlineMs: 53_000,
      }),
    );
    expect(slowSignOutcome).toEqual({ _tag: "Timeout", phase: "total" });
    expect(dnsCallsAfterSlowSign).toBe(0);

    let overrideClock = 52_800;
    let overrideRequestSeen = false;
    const overrideSender = makeOutboundWebhookSender({
      cipher,
      sign: testSigner,
      nowMs: () => overrideClock,
      deliver: (url, req, opts) =>
        deliverToStoredDestination(url, req, opts).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              overrideRequestSeen = true;
            }),
          ),
        ),
      egressOptions: {
        allowLoopback: true,
        ca: caPem,
        lookup: async () => {
          overrideClock += 300;
          return [{ address: "127.0.0.1", family: 4 }];
        },
      },
    });
    const overrideOutcome = await Effect.runPromise(
      overrideSender.send({
        workspaceId: wsId,
        connectionId: connId,
        deliveryId,
        destinationUrl,
        envelopes: [{ secretId: s1, version: 2, ...sealed1.value }],
        rawBody: body,
        timeoutMs: 200,
        deadlineMs: 53_000,
      }),
    );
    expect(overrideOutcome).toEqual({ _tag: "Timeout", phase: "total" });
    expect(overrideRequestSeen).toBe(false);
  });
});
