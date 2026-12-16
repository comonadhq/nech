import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretCipher } from "@nech/auth";
import {
  createConnection,
  createRlsDb,
  loadDeliveryPayloadInTx,
  setConnectionSecret,
} from "@nech/db";
import { signOutboundWebhook } from "@nech/protocols";
import {
  buildDeliveryWebhookBody,
  buildPointerWakeWebhookBody,
  createWorkerRuntime,
  deliverToStoredDestination,
} from "@nech/runtime";
import {
  fixture,
  must,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { expect, test } from "bun:test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
async function receiver() {
  const dir = mkdtempSync(join(tmpdir(), "nech-b20-tls-"));
  const keyPath = join(dir, "key.pem");
  const certPath = join(dir, "cert.pem");
  let key: string;
  let cert: string;
  try {
    const pem = Bun.spawnSync(
      [
        "openssl",
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=localhost",
        "-addext",
        "subjectAltName=DNS:localhost",
        "-keyout",
        keyPath,
        "-out",
        certPath,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    if (pem.exitCode !== 0) throw Error(pem.stderr.toString());
    key = readFileSync(keyPath, "utf8");
    cert = readFileSync(certPath, "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const bodies: string[] = [];
  const server = createServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push(Buffer.concat(chunks).toString());
      res.writeHead(200);
      res.end();
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  if (!addr || typeof addr === "string") throw Error("no receiver port");
  return {
    cert,
    bodies,
    url: "https://localhost:" + addr.port + "/events",
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function verify(f: Fixture, transport: "a2a" | "webhook") {
  const cipher = createSecretCipher({
    activeKeyId: "worker",
    keys: new Map([["worker", randomBytes(32)]]),
  });

  for (const deliveryPayloadMode of ["full", "pointer"] as const) {
    const created = must(
      await createConnection(f.db, f.human, {
        participant: {
          mode: "create",
          participantKind: "agent",
          displayName: deliveryPayloadMode + " receiver",
        },
        transport,
        provider: "chatgpt",
        destinationHost: "hooks.acme-agent.dev",
        destinationUrl: "https://hooks.acme-agent.dev/events",
        deliveryPayloadMode,
      }),
    );
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values(${f.ws},${f.conv},${created.participantId},'member')`;
    must(
      await setConnectionSecret(f.db, f.human, cipher, {
        connectionId: created.connectionId,
        purpose: "outbound_sign",
      }),
    );
  }
  await f.enableAllMessages();
  const posted = await f.post();
  const sink = await receiver();
  const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
  const expected: string[] = [];
  const delivery = createWorkerRuntime(worker, {
    cipher,
    sign: signOutboundWebhook,
    loadPayload: async (tx, id, lease) => {
      const loaded = await loadDeliveryPayloadInTx(tx, id, lease);
      if (!loaded.ok || !loaded.value || loaded.value.mode === "inactive")
        throw Error(JSON.stringify(loaded));
      const payload = loaded.value;
      expect(payload.record).toMatchObject({ transport, provider: "chatgpt" });
      let raw: string;
      if (payload.mode === "pointer") {
        raw = buildPointerWakeWebhookBody(payload.record);
        expect(Object.keys(JSON.parse(raw))).toHaveLength(8);
      } else {
        const full = buildDeliveryWebhookBody(f.ws, payload.record);
        if (!full.ok) throw Error(full.reason);
        raw = full.rawBody;
        expect(raw).toContain("message.appended");
      }
      expected.push(
        transport === "webhook"
          ? raw
          : JSON.stringify({
              jsonrpc: "2.0",
              id,
              method: "message/send",
              params: {
                message: {
                  kind: "message",
                  role: "agent",
                  messageId: id,
                  contextId: f.conv,
                  parts: [{ kind: "data", data: JSON.parse(raw) }],
                },
              },
            }),
      );
      return loaded;
    },
    deliver: (_url, req, options) =>
      deliverToStoredDestination(sink.url, req, {
        ...options,
        ca: sink.cert,
        allowLoopback: true,
        lookup: async () => [{ address: "127.0.0.1", family: 4 }],
      }),
  });
  try {
    expect(
      must(
        await delivery.runDeliveryJob({
          workspaceId: f.ws,
          outboxId: posted.outbox,
        }),
      ),
    ).toMatchObject({ sent: 2, attempted: 2 });
    expect(sink.bodies.sort()).toEqual(expected.sort());
  } finally {
    await delivery.dispose();
    await worker.close();
    await sink.close();
  }
}
test("[control:b20-a2a-outbound] A2A wraps full and pointer deliveries", () =>
  fixture((f) => verify(f, "a2a")));
test("[control:b20-frozen-bodies] webhook bytes match the frozen full and pointer encoders", () =>
  fixture((f) => verify(f, "webhook")));
