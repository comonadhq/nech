import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSecretCipher } from "@nech/auth";
import {
  createConnection,
  createRlsDb,
  inspectIdleConnection,
  listDueHeldWakes,
  listDueOutboxForWorker,
  setConnectionSecret,
} from "@nech/db";
import { signOutboundWebhook } from "@nech/protocols";
import {
  createHeldWakeReleaseRuntime,
  createWorkerRuntime,
  deliverToStoredDestination,
  type DeliveryEnqueueNotification,
} from "@nech/runtime";
import {
  first,
  fixture,
  must,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { expect, test } from "bun:test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";
import {
  createConfiguredHeldWakeReleaseRuntime,
  releaseHeldWakesTask,
  HELD_WAKE_TASK_MAX_DURATION_SECONDS,
} from "../src/governance";
test("the minute task boots with only a worker database and obeys the deadline", async () => {
  expect(releaseHeldWakesTask.id).toBe("release-held-wakes");
  expect(HELD_WAKE_TASK_MAX_DURATION_SECONDS).toBe(60);
  let time = 0;
  const configured = createConfiguredHeldWakeReleaseRuntime(
    { WORKER_DATABASE_URL: WORKER_RUNTIME_URL },
    { nowMs: () => (time += 45000) },
  );
  try {
    expect(await configured.runtime.runHeldWakeRelease()).toEqual({
      ok: true,
      value: {
        scanned: 0,
        stoppedBy: "deadline",
        released: 0,
        dropped: 0,
        held: 0,
        busy: 0,
        missing: 0,
        failed: 0,
      },
    });
  } finally {
    await configured.close();
  }
});

async function setup(f: Fixture) {
  const cipher = createSecretCipher({
    activeKeyId: "worker",
    keys: new Map([["worker", randomBytes(32)]]),
  });
  const connections = [];
  const participants: string[] = [];
  for (const deliveryPayloadMode of ["full", "pointer"] as const) {
    const created = must(
      await createConnection(f.db, f.human, {
        participant: {
          mode: "create",
          participantKind: "agent",
          displayName: deliveryPayloadMode + " receiver",
        },
        transport: "webhook",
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
    connections.push(created.connectionId);
    participants.push(created.participantId);
  }
  let version = 0;
  async function set(rules: object) {
    const result = await f.tenant(async (tx) =>
      first(
        await tx`select outcome,version from private.set_policy_in_tx('channel',${f.conv},null,null,${version},${JSON.stringify({ wakeMode: "all_messages", ...rules })}::text::jsonb)`,
      ),
    );
    expect(result).toEqual({ outcome: "ok", version: ++version });
  }
  async function expand(outbox: string, count: number) {
    const row = await f.worker(outbox, async (tx) =>
      first(
        await tx`select outcome,target_count from private.expand_outbox_in_tx(${outbox})`,
      ),
    );
    expect(row).toEqual({ outcome: "expanded", target_count: count });
  }
  async function post(count = 0) {
    const posted = await f.post();
    await expand(posted.outbox, count);
    return posted;
  }
  const held = async () =>
    Array.from(
      await f.admin`select connection_id,latest_message_id,latest_sequence::text,hold_reason,held_count from private.held_wakes where workspace_id=${f.ws} order by connection_id`,
    );
  const worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 1 });
  const jobs: DeliveryEnqueueNotification[] = [];
  const runtime = createHeldWakeReleaseRuntime(worker, {
    pageSize: 2,
    deliveryNotifier: async (job) => {
      if (job.workspaceId === f.ws) jobs.push(job);
    },
  });
  const sweep = async () => {
    jobs.length = 0;
    const result = must(await runtime.runHeldWakeRelease());
    expect(result.stoppedBy).toBe("drained");
    expect(result.failed).toBe(0);
    return jobs;
  };
  const refill = async () => {
    await f.admin`update private.policy_buckets set tat=now()-interval '1 minute' where workspace_id=${f.ws} and bucket='wake'`;
    await f.admin`update private.held_wakes set release_after=now()-interval '1 second' where workspace_id=${f.ws} and release_after is not null`;
  };
  const revoke = async () => {
    await f.admin`update public.connections set status='revoked',revoked_at=now() where workspace_id=${f.ws}`;
  };
  return {
    cipher,
    worker,
    connections: connections.sort(),
    participants,
    post,
    expand,
    set,
    held,
    refill,
    sweep,
    revoke,
    close: async () => {
      await runtime.dispose();
      await worker.close();
    },
  };
}

test("[control:b19-held-wake] each connection coalesces out of order, rechecks targeting, and drops revoked rows", () =>
  fixture(async (f) => {
    const s = await setup(f);
    try {
      await s.set({ paused: true });
      const older = await f.post(),
        newer = await f.post();
      await s.expand(newer.outbox, 0);
      await s.expand(older.outbox, 0);
      const expected = s.connections.map((connection_id) => ({
        connection_id,
        latest_message_id: newer.id,
        latest_sequence: newer.sequence,
        hold_reason: "paused",
        held_count: 2,
      }));
      expect(await s.held()).toEqual(expected);
      for (const wakeMode of ["manual", "mentions_and_requests"]) {
        await s.set({ wakeMode });
        await s.post();
        expect(await s.sweep()).toEqual([]);
        expect(await s.held()).toEqual(expected);
      }
      const now = new Date();
      const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
      await s.set({
        quietWindow: {
          startMinute: (minute + 1430) % 1440,
          endMinute: (minute + 10) % 1440,
        },
      });
      expect(await s.sweep()).toEqual([]);
      expect(await s.held()).toEqual(
        expected.map((row) => ({ ...row, hold_reason: "quiet" })),
      );
      await s.set({ wakeRatePerMinute: 1 });
      await f.admin`insert into private.policy_buckets(workspace_id,bucket,subject_id,conversation_key,tat) select workspace_id,'wake',id,'00000000-0000-0000-0000-000000000000',now()+interval '1 minute' from public.connections where workspace_id=${f.ws}`;
      await f.admin`update private.held_wakes set release_after=null where workspace_id=${f.ws}`;
      expect(await s.sweep()).toEqual([]);
      expect(await s.held()).toEqual(
        expected.map((row) => ({ ...row, hold_reason: "rate" })),
      );
      await s.revoke();
      await s.refill();
      expect(await s.sweep()).toEqual([]);
      expect(await s.held()).toEqual([]);
      expect(
        first(
          await f.admin`select count(*)::int n from public.deliveries where workspace_id=${f.ws}`,
        ),
      ).toEqual({ n: 0 });
    } finally {
      await f.admin`delete from private.held_wakes where workspace_id=${f.ws}`;
      await s.close();
    }
  }));

async function receiver() {
  const dir = mkdtempSync(join(tmpdir(), "nech-b19-tls-"));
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
  const bodies: unknown[] = [];
  const server = createServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      bodies.push(JSON.parse(Buffer.concat(chunks).toString()));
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

test("[control:b19-held-release] 300 seeded actions preserve the latest held message and deliver one frozen pointer per connection", () =>
  fixture(async (f) => {
    const sink = await receiver();
    const s = await setup(f);
    const delivery = createWorkerRuntime(s.worker, {
      cipher: s.cipher,
      sign: signOutboundWebhook,
      deliver: (_url, req, options) =>
        deliverToStoredDestination(sink.url, req, {
          ...options,
          ca: sink.cert,
          allowLoopback: true,
          lookup: async () => [{ address: "127.0.0.1", family: 4 }],
        }),
    });
    try {
      let seed = 1919;
      const random = () => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return seed >>> 28;
      };
      let latest: Awaited<ReturnType<typeof s.post>> | undefined;
      let count = 0,
        releases = 0;
      let mode: "paused" | "manual" | "targeted" | "resume" = "paused";
      const verify = async () => {
        const rows = await s.held();
        if (latest === undefined) {
          expect(rows).toEqual([]);
          return;
        }
        expect(rows).toEqual(
          s.connections.map((connection_id) => ({
            connection_id,
            latest_message_id: latest?.id,
            latest_sequence: latest?.sequence,
            hold_reason: "paused",
            held_count: count,
          })),
        );
      };
      const initial = [
        "pause",
        "post",
        "targeted",
        "sweep",
        "manual",
        "post",
        "sweep",
        "refill",
        "resume",
        "sweep",
      ] as const;
      const actions = [
        "pause",
        "pause",
        "post",
        "post",
        "post",
        "targeted",
        "manual",
        "refill",
        "resume",
        "resume",
        "sweep",
        "sweep",
        "sweep",
        "post",
        "pause",
        "resume",
      ] as const;
      for (let step = 0; step < 300; step++) {
        const action =
          step < initial.length
            ? initial[step]
            : step === 298
              ? "resume"
              : step === 299
                ? "sweep"
                : actions[random()];
        if (action === undefined) throw Error("invalid action");
        switch (action) {
          case "pause":
            mode = "paused";
            await s.set({ paused: true });
            break;
          case "targeted":
            mode = "targeted";
            await s.set({ wakeMode: "mentions_and_requests" });
            break;
          case "manual":
            mode = "manual";
            await s.set({ wakeMode: "manual" });
            break;
          case "resume":
            mode = "resume";
            await s.set({});
            break;
          case "refill":
            await s.refill();
            break;
          case "post": {
            const direct = mode === "resume" && latest === undefined;
            const posted = await s.post(direct ? 2 : 0);
            if (!direct && (mode === "paused" || mode === "resume")) {
              latest = posted;
              count++;
            }
            break;
          }
          case "sweep": {
            const jobs = await s.sweep();
            if (mode !== "resume" || latest === undefined) {
              expect(jobs).toHaveLength(0);
              break;
            }
            expect(jobs).toHaveLength(2);
            const connections: string[] = [];
            for (const job of jobs) {
              expect(job.idempotencyKey).toBe("outbox:" + job.outboxId);
              const row = first(
                await f.admin<
                  {
                    connection_id: string;
                    delivery_id: string;
                    posted_at: Date;
                  }[]
                >`select d.connection_id,d.id delivery_id,m.posted_at from public.deliveries d join public.messages m on m.id=d.message_id where d.outbox_id=${job.outboxId} and d.next_attempt_at<=now()`,
              );
              connections.push(row.connection_id);
              await f.admin`update public.deliveries set next_attempt_at='2000-01-01' where outbox_id=${job.outboxId}`;
              expect(
                must(await listDueOutboxForWorker(s.worker, 500)),
              ).toContainEqual({ workspaceId: f.ws, outboxId: job.outboxId });
              const result = must(
                await delivery.runDeliveryJob({
                  workspaceId: f.ws,
                  outboxId: job.outboxId,
                }),
              );
              expect(result.sent).toBe(1);
              expect(sink.bodies.shift()).toEqual({
                event: "message.appended",
                workspaceId: f.ws,
                conversationId: f.conv,
                deliveryId: row.delivery_id,
                messageId: latest.id,
                sequence: latest.sequence,
                threadRootMessageId: null,
                postedAt: row.posted_at.toISOString(),
              });
            }
            expect(connections.sort()).toEqual(s.connections);
            releases++;
            latest = undefined;
            count = 0;
            break;
          }
          default: {
            const unhandled: never = action;
            return unhandled;
          }
        }
        await verify();
      }
      expect(releases).toBeGreaterThan(1);
      expect(sink.bodies).toEqual([]);
      const idle = must(await inspectIdleConnection(s.worker));
      expect(Object.keys(idle.claims)).toHaveLength(16);
      expect(Object.values(idle.claims)).toEqual(Array(16).fill(null));
    } finally {
      await delivery.dispose();
      await s.close();
      await sink.close();
    }
  }));

test("policy edits reevaluate future held wakes immediately without rescanning unchanged rows", () =>
  fixture(async (f) => {
    const s = await setup(f);
    try {
      const now = new Date();
      const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
      await s.set({
        quietWindow: {
          startMinute: (minute + 1435) % 1440,
          endMinute: (minute + 120) % 1440,
        },
      });
      await s.post(0);
      const readReleaseAfter = async () =>
        Array.from(
          await f.admin<
            { connection_id: string; release_after: Date | null }[]
          >`select connection_id,release_after from private.held_wakes where workspace_id=${f.ws} order by connection_id`,
        );
      const longHold = await readReleaseAfter();
      expect(longHold).toHaveLength(2);
      const longTimes = longHold.map(
        (row) => row.release_after?.getTime() ?? 0,
      );
      expect(longTimes.every((ms) => ms > Date.now() + 90 * 60_000)).toBe(true);
      expect(await s.sweep()).toEqual([]);

      await s.set({
        quietWindow: {
          startMinute: (minute + 1435) % 1440,
          endMinute: (minute + 30) % 1440,
        },
      });
      expect(await s.sweep()).toEqual([]);
      const shortHold = await readReleaseAfter();
      expect(shortHold).toHaveLength(2);
      for (let i = 0; i < shortHold.length; i++) {
        const beforeMs = longTimes[i] ?? 0;
        const afterMs = shortHold[i]?.release_after?.getTime() ?? 0;
        expect(afterMs).toBeGreaterThan(Date.now() + 10 * 60_000);
        expect(beforeMs - afterMs).toBeGreaterThan(60 * 60_000);
      }

      const dueAfterSync = must(
        await listDueHeldWakes(s.worker, { limit: 500 }),
      ).filter((row) => row.workspaceId === f.ws);
      expect(dueAfterSync).toEqual([]);

      await s.set({});
      const coalesced = await s.post(0);
      const dueAfterRemoval = must(
        await listDueHeldWakes(s.worker, { limit: 500 }),
      ).filter((row) => row.workspaceId === f.ws);
      expect(dueAfterRemoval).toHaveLength(2);
      const released = await s.sweep();
      expect(released).toHaveLength(2);
      expect(await s.held()).toEqual([]);
      const deliveredMessages = Array.from(
        await f.admin<
          { message_id: string }[]
        >`select distinct message_id from public.deliveries where workspace_id=${f.ws}`,
      );
      expect(deliveredMessages).toEqual([{ message_id: coalesced.id }]);
    } finally {
      await f.admin`delete from private.held_wakes where workspace_id=${f.ws}`;
      await s.close();
    }
  }));

test("paused and target-mismatch holds stay out of sweeps until policy changes or a waking message arrives", () =>
  fixture(async (f) => {
    const s = await setup(f);
    try {
      const dueForWs = async () =>
        must(await listDueHeldWakes(s.worker, { limit: 500 })).filter(
          (row) => row.workspaceId === f.ws,
        );

      await s.set({ paused: true });
      await s.post(0);
      expect(await s.held()).toHaveLength(2);
      expect(await dueForWs()).toEqual([]);
      expect(await s.sweep()).toEqual([]);
      expect(await dueForWs()).toEqual([]);

      await f.tenant(async (tx) =>
        first(
          await tx`select outcome from private.set_policy_in_tx('workspace',null,null,null,0,'{"paused":true}'::jsonb)`,
        ),
      );
      expect(await dueForWs()).toHaveLength(2);
      expect(await s.sweep()).toEqual([]);
      expect(await dueForWs()).toEqual([]);

      await f.admin`delete from public.policies where workspace_id=${f.ws} and scope='workspace'`;
      await s.set({});
      expect(await dueForWs()).toHaveLength(2);
      expect(await s.sweep()).toHaveLength(2);
      expect(await s.held()).toEqual([]);

      await s.set({ paused: true });
      await s.post(0);
      await s.set({ wakeMode: "mentions_and_requests" });
      expect(await dueForWs()).toHaveLength(2);
      expect(await s.sweep()).toEqual([]);
      expect(await dueForWs()).toEqual([]);

      const targetParticipant = s.participants[0];
      if (targetParticipant === undefined) throw Error("missing participant");
      const mentioned = await f.tenant(async (tx) =>
        first(
          await tx<
            { outcome: string; message_id: string; outbox_id: string }[]
          >`
            select outcome,message_id,outbox_id
              from private.append_message_in_tx(
                ${f.conv},${randomUUID()},${"c".repeat(64)},
                '[{"type":"text","text":"Ping"}]'::jsonb,
                null,false,${[targetParticipant]}::uuid[],null,null,null,array[]::uuid[]
              )`,
        ),
      );
      expect(mentioned.outcome).toBe("ok");
      await s.expand(mentioned.outbox_id, 0);
      expect(await dueForWs()).toHaveLength(1);
      expect(await s.sweep()).toHaveLength(1);
      expect(await dueForWs()).toEqual([]);
      expect(await s.held()).toHaveLength(1);
    } finally {
      await f.admin`delete from private.held_wakes where workspace_id=${f.ws}`;
      await s.close();
    }
  }));
