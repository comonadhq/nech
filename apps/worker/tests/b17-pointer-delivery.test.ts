import { expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretCipher, authenticateBearerToken } from "@nech/auth";
import {
  blockContactInTx,
  createPgCredentialLookupStore,
  createRlsDb,
  loadDeliveryPayloadInTx,
  revokeContactInTx,
  setContactWebhookInTx,
} from "@nech/db";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import { deliverToStoredDestination, createWorkerRuntime } from "@nech/runtime";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  fixture,
  hook,
  must,
  first,
} from "../../../packages/db/tests/b17-schema-counts.test";

const cipher = createSecretCipher({
  activeKeyId: "test",
  keys: new Map([["test", randomBytes(32)]]),
});
for (const loss of ["unrelated", "revoked"] as const) {
  test(
    "[control:b17-worker-pointer] " +
      loss +
      " target at load completes once without sending",
    () =>
      fixture(async (f) => {
        await f.enableAllMessages();
        const c = await f.joinContact();
        const h = hook();
        must(await f.run((tx) => setContactWebhookInTx(tx, h), c.principal));
        const msg = await f.post();
        const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
        let sends = 0;
        const loads: string[] = [];
        const runtime = createWorkerRuntime(worker, {
          cipher,
          sign: signOutboundWebhook,
          loadPayload: async (tx, id, lease) => {
            if (loss === "revoked")
              must(await f.run((t) => revokeContactInTx(t, c.id, null)));
            else {
              const other = await f.channel();
              await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role,history_mode,history_floor_sequence) values(${f.ws},${other},${c.participantId},'guest','none',0)`;
              await f.admin`update public.conversation_members set revoked_at=now(),removal_reason='admin_removed' where participant_id=${c.participantId} and conversation_id=${f.conv}`;
            }
            const loaded = await loadDeliveryPayloadInTx(tx, id, lease);
            if (loaded.ok && loaded.value) loads.push(loaded.value.mode);
            return loaded;
          },
          deliver: () => {
            sends++;
            throw new Error("inactive target sent");
          },
        });
        try {
          const result = must(
            await runtime.runDeliveryJob({
              workspaceId: f.ws,
              outboxId: msg.outbox,
            }),
          );
          expect(loads).toEqual(["inactive"]);
          expect(result).toMatchObject({
            attempted: 1,
            sent: 0,
            deadLettered: 1,
            retrying: 0,
            stoppedBy: "drained",
          });
          expect(sends).toBe(0);
          const rows =
            await f.admin`select d.status,d.dead_letter_reason,a.failure_code from public.deliveries d join private.delivery_attempts a on a.delivery_id=d.id where d.outbox_id=${msg.outbox}`;
          expect([...rows]).toEqual([
            {
              status: "dead_letter",
              dead_letter_reason: "TARGET_REVOKED",
              failure_code: "TARGET_REVOKED",
            },
          ]);
        } finally {
          await runtime.dispose();
          await worker.close();
        }
      }),
  );
}

test("two loaded pointers finish signed sends after a block while later loads, claims, redrive and authentication stop", () =>
  fixture(async (f) => {
    await f.enableAllMessages();
    const c = await f.joinContact();
    const h = hook();
    const key = randomBytes(32);
    const envelope = must(
      cipher.seal(key, {
        workspaceId: f.ws,
        connectionId: h.connectionId,
        secretId: h.secretId,
        purpose: "outbound_sign",
      }),
    );
    must(
      await f.run(
        (tx) => setContactWebhookInTx(tx, { ...h, ...envelope }),
        c.principal,
      ),
    );
    const firstMessage = await f.post(),
      secondMessage = await f.post(),
      pending = await f.post();
    await f.worker(
      pending.outbox,
      async (tx) =>
        await tx`select * from private.expand_outbox_in_tx(${pending.outbox})`,
    );
    const dir = mkdtempSync(join(tmpdir(), "nech-pointer-"));
    try {
      const cert = Bun.spawnSync(
        [
          "openssl",
          "req",
          "-x509",
          "-newkey",
          "rsa:2048",
          "-nodes",
          "-days",
          "1",
          "-subj",
          "/CN=localhost",
          "-addext",
          "subjectAltName=DNS:localhost",
          "-keyout",
          "key",
          "-out",
          "cert",
        ],
        { cwd: dir, stdout: "pipe", stderr: "pipe" },
      );
      if (cert.exitCode !== 0) throw new Error(cert.stderr.toString());
      const ca = readFileSync(join(dir, "cert"));
      const sends: { body: string; headers: Headers }[] = [];
      const server = createServer(
        { key: readFileSync(join(dir, "key")), cert: ca },
        (request, response) => {
          const chunks: Buffer[] = [];
          request.on("data", (chunk: Buffer) => chunks.push(chunk));
          request.on("end", () => {
            const headers = new Headers();
            for (const name of [
              "webhook-id",
              "webhook-timestamp",
              "webhook-signature",
            ])
              headers.set(name, String(request.headers[name]));
            sends.push({
              body: Buffer.concat(chunks).toString("utf8"),
              headers,
            });
            response.writeHead(200);
            response.end();
          });
        },
      );
      await new Promise<void>((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
      });
      const addr = server.address();
      if (!addr || typeof addr === "string") throw new Error("missing port");
      const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
      const release = Promise.withResolvers<void>();
      const loads: string[] = [];
      const runtime = createWorkerRuntime(worker, {
        cipher,
        sign: signOutboundWebhook,
        loadPayload: async (tx, id, lease) => {
          const loaded = await loadDeliveryPayloadInTx(tx, id, lease);
          if (!loaded.ok || loaded.value?.mode !== "pointer") return loaded;
          loads.push(loaded.value.record.pointer.messageId);
          if (loads.length === 2) {
            try {
              must(await f.run((t) => blockContactInTx(t, c.id, null)));
              release.resolve();
            } catch (error) {
              release.reject(error);
            }
          }
          await release.promise;
          const inactive = must(await loadDeliveryPayloadInTx(tx, id, lease));
          expect(inactive?.mode).toBe("inactive");
          return loaded;
        },
        deliver: (_url, request, options) =>
          deliverToStoredDestination(
            "https://localhost:" + addr.port + "/events",
            request,
            {
              ...options,
              ca,
              allowLoopback: true,
              lookup: async () => [{ address: "127.0.0.1", family: 4 }],
            },
          ),
      });
      try {
        const run = (outboxId: string) =>
          runtime.runDeliveryJob({ workspaceId: f.ws, outboxId });
        const results = await Promise.all([
          run(firstMessage.outbox),
          run(secondMessage.outbox),
        ]);
        expect(results.map((r) => must(r).sent)).toEqual([1, 1]);
        expect(sends).toHaveLength(2);
        for (const { headers, body } of sends) {
          const parsed: unknown = JSON.parse(body);
          if (
            typeof parsed !== "object" ||
            !parsed ||
            !("deliveryId" in parsed) ||
            !("messageId" in parsed)
          )
            throw new Error("not a pointer");
          expect(Object.keys(parsed)).toEqual([
            "event",
            "deliveryId",
            "workspaceId",
            "conversationId",
            "messageId",
            "sequence",
            "threadRootMessageId",
            "postedAt",
          ]);
          expect(loads).toContain(String(parsed.messageId));
          expect(
            must(
              verifyStandardWebhookHeaders(
                headers,
                body,
                "whsec_" + key.toString("base64"),
              ),
            ).webhookId,
          ).toBe("dlv_" + String(parsed.deliveryId));
        }
        expect(must(await run(pending.outbox))).toMatchObject({
          sent: 0,
          deadLettered: 1,
        });
        expect(
          await f.tenant(
            async (tx) =>
              first(
                await tx`select outcome from private.redrive_deliveries_in_tx(null,${h.connectionId},10)`,
              ).outcome,
          ),
        ).toBe("target_inactive");
        expect(
          await authenticateBearerToken(
            createPgCredentialLookupStore(f.db),
            c.token,
            f.ws,
          ),
        ).toEqual({
          ok: false,
          error: { _tag: "ContactInactive", status: "blocked" },
        });
        expect(sends).toHaveLength(2);
      } finally {
        await runtime.dispose();
        await worker.close();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }));
