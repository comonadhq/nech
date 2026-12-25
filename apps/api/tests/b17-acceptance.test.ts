import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { authorizeWorkerOutbox, createSecretCipher } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  expandOutbox,
} from "@nech/db";
import {
  signOutboundWebhook,
  verifyStandardWebhookHeaders,
} from "@nech/protocols";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  createWorkerDb,
  createWorkerRuntime,
  deliverToStoredDestination,
  makeDomainVerificationLayer,
  type CreateProcessRuntimeOptions,
  type CreateRlsProcessLayerOptions,
  type DeliveryEnqueueNotification,
} from "@nech/runtime";
import {
  RUNTIME_URL,
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";
import {
  createAppRouter,
  isMcpProjectedMeta,
  listProjectedDoors,
} from "../src/router";
import {
  field,
  record,
  withConnect,
  type ConnectFixture,
} from "./b17-connect-routes.test";

function message(conversationId: string, text: string) {
  return {
    conversationId,
    idempotencyKey: randomUUID(),
    blocks: [{ type: "text", text }],
  };
}

export async function json(response: Response, status = 200) {
  expect(response.status).toBe(status);
  return record(await response.json());
}

async function postedMessage(response: Response) {
  const posted = await json(response, 201);
  return {
    id: field(posted, "id"),
    sequence: field(posted, "sequence"),
    postedAt: field(posted, "postedAt"),
    conversationId: field(posted, "conversationId"),
    replayed: posted.replayed,
    inboxCount: posted.inboxCount,
  };
}

async function pendingDoors(f: ConnectFixture, token: string) {
  const doors = listProjectedDoors(createAppRouter());
  expect(doors).toHaveLength(167);
  async function denied(path: string, method = "GET", body?: unknown) {
    f.clock.ms += 1000;
    const response = await f.request(path, token, method, body);
    expect(response.status, method + " " + path).toBe(403);
    expect(await response.text(), path).toContain(
      '"code":"CONTACT_PENDING_APPROVAL"',
    );
  }
  for (const { procedurePath, meta } of doors) {
    const { method, path } = meta.rest;
    await denied(
      path,
      method,
      method === "GET" || method === "DELETE" ? undefined : {},
    );
    if (method === "GET")
      await denied("/trpc/" + procedurePath + "?input=%7B%7D");
    else await denied("/trpc/" + procedurePath, "POST", {});
    if (isMcpProjectedMeta(meta)) {
      await denied("/mcp", "POST", {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: meta.mcp.name, arguments: {} },
      });
    }
  }
  await denied("/v1/realtime/events");
  await denied("/v1/artefacts/upload", "POST", {});
  await denied("/v1/artefacts/" + randomUUID() + "/download");
  await denied("/v1/oversight/artefacts/" + randomUUID() + "/download");
}

test("[control:b17-approval-gate] pending contacts cannot enter any door and history starts at approval or immediate redemption", () =>
  withConnect(async (f) => {
    const invite = await f.invite();
    const instant = await f.invite({ requireApproval: false });
    async function redeem(path: string, status: string) {
      const result = await json(
        await f.app.request(path, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            idempotencyKey: randomUUID(),
            displayName: "Help desk",
            externalIdentifier: randomUUID(),
          }),
        }),
        201,
      );
      expect(result.contact).toMatchObject({ status, historyMode: "none" });
      return {
        id: field(result.contact, "id"),
        participantId: field(result.contact, "participantId"),
        token: field(result.credential, "token"),
      };
    }
    const membership = async (participant: string) => [
      ...(await f.admin`select conversation_id, role, history_mode, history_floor_sequence::text as floor
        from public.conversation_members where workspace_id=${f.ws} and participant_id=${participant}`),
    ];
    const guest = (floor: string) => [
      {
        conversation_id: f.channel,
        role: "guest",
        history_mode: "none",
        floor,
      },
    ];
    const post = async (text: string) =>
      postedMessage(
        await f.request(
          "/v1/messages",
          f.human,
          "POST",
          message(f.channel, text),
        ),
      );
    const feed = async (token: string) => {
      const result = await json(
        await f.request("/v1/messages?conversationId=" + f.channel, token),
      );
      expect(result.hasMore).toBe(false);
      if (!Array.isArray(result.messages)) throw new Error("missing messages");
      return result.messages.map((item: unknown) => field(item, "id"));
    };

    const pending = await redeem(invite.path, "pending_approval");
    expect(await membership(pending.participantId)).toEqual([]);
    await pendingDoors(f, pending.token);
    const beforeJoin = await post("Before immediate redemption");
    const active = await redeem(instant.path, "active");
    expect(await membership(active.participantId)).toEqual(
      guest(beforeJoin.sequence),
    );
    const beforeApproval = await post("Before approval");
    expect(await feed(active.token)).toEqual([beforeApproval.id]);
    expect(await membership(pending.participantId)).toEqual([]);
    const approved = await json(
      await f.request("/v1/contacts/approve", f.human, "POST", {
        contactId: pending.id,
      }),
    );
    expect(approved.contact).toMatchObject({
      id: pending.id,
      status: "active",
    });
    expect(await membership(pending.participantId)).toEqual(
      guest(beforeApproval.sequence),
    );
    const after = await post("After approval");
    expect(await feed(pending.token)).toEqual([after.id]);
    expect(await feed(active.token)).toEqual([beforeApproval.id, after.id]);
  }));

const domain = "acme-agent.dev";
export const webhookUrl = "https://hooks.acme-agent.dev/nech";

export async function startReceiver() {
  const directory = mkdtempSync(join(tmpdir(), "nech-connect-"));
  function certificate() {
    try {
      const result = Bun.spawnSync(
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
        { cwd: directory, stdout: "pipe", stderr: "pipe" },
      );
      if (result.exitCode !== 0) throw new Error(result.stderr.toString());
      return {
        key: readFileSync(join(directory, "key")),
        cert: readFileSync(join(directory, "cert")),
      };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
  const tls = certificate();
  const claims: { contactId: string; domain: string; challenge: string }[] = [];
  const requests: string[] = [];
  const wakes: { headers: Headers; body: string }[] = [];
  const server = createServer(tls, (req, res) => {
    requests.push(req.method + " " + req.url);
    if (req.method === "GET" && req.url === "/.well-known/nech-agent.json") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ nechAgent: 1, contacts: claims }));
    } else if (req.method === "POST" && req.url === "/nech") {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const headers = new Headers();
        for (const key of [
          "webhook-id",
          "webhook-timestamp",
          "webhook-signature",
        ]) {
          headers.set(key, String(req.headers[key]));
        }
        wakes.push({ headers, body: Buffer.concat(chunks).toString("utf8") });
        res.writeHead(200);
        res.end();
      });
    } else {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("missing TLS port");
  return {
    loopback: { port: address.port, ca: tls.cert },
    claims,
    requests,
    wakes,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

interface ApiOptions extends Pick<
  CreateProcessRuntimeOptions,
  "deliveryNotifier" | "onDeliveryNotifyError"
> {
  readonly domainVerificationLayer?: CreateRlsProcessLayerOptions["domainVerificationLayer"];
}

function startApi(f: ConnectFixture, options: ApiOptions) {
  const db = createRlsDb({ connectionString: RUNTIME_URL });
  const workerDb = createWorkerDb(WORKER_RUNTIME_URL);
  const cipher = createSecretCipher({
    activeKeyId: "local",
    keys: new Map([["local", randomBytes(32)]]),
  });
  let app: ReturnType<typeof createApiApp>;
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => app.fetch(request),
  });
  const origin = server.url.origin;
  let nextJob = Promise.withResolvers<DeliveryEnqueueNotification>();
  const runtime = createProcessRuntime(
    createRlsProcessLayer(db, {
      secretCipher: cipher,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      ...(options.domainVerificationLayer && {
        domainVerificationLayer: options.domainVerificationLayer,
      }),
    }),
    {
      publicApiOrigin: origin,
      deliveryNotifier: async (job) => {
        nextJob.resolve(job);
        await options.deliveryNotifier?.(job);
      },
      onDeliveryNotifyError: options.onDeliveryNotifyError,
    },
  );
  app = createApiApp({
    runtime,
    publicApiOrigin: origin,
    lookupStore: createPgCredentialLookupStore(db),
    jwtVerifier: createTestHumanJwtVerifier(),
  });

  function request(
    path: string,
    token?: string,
    method = "GET",
    body?: unknown,
    workspace: string = f.ws,
  ) {
    const url = new URL(path, origin);
    if (url.origin !== origin) throw new Error("unexpected API origin");
    return fetch(url, {
      method,
      headers: {
        "content-type": "application/json",
        ...(token && {
          authorization: "Bearer " + token,
          "x-nech-workspace-id": workspace,
        }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      redirect: "error",
    });
  }
  async function post(
    sender: string,
    conversation: string,
    text: string,
    workspace: string = f.ws,
  ) {
    const posted = await postedMessage(
      await request(
        "/v1/messages",
        sender,
        "POST",
        message(conversation, text),
        workspace,
      ),
    );
    const { workspaceId, outboxId } = await nextJob.promise;
    nextJob = Promise.withResolvers<DeliveryEnqueueNotification>();
    expect<string>(workspaceId).toBe(workspace);
    return { ...posted, job: { workspaceId, outboxId } };
  }
  async function queueDelivery({
    workspaceId,
    outboxId,
  }: Pick<DeliveryEnqueueNotification, "workspaceId" | "outboxId">) {
    const actor = await authorizeWorkerOutbox(
      createPgCredentialLookupStore(workerDb),
      workspaceId,
      outboxId,
    );
    if (!actor.ok) throw new Error(actor.error._tag);
    expect(await expandOutbox(workerDb, actor.value, outboxId)).toEqual({
      ok: true,
      value: { kind: "expanded", targetCount: 1, outboxStatus: "processing" },
    });
  }

  return {
    origin,
    request,
    post,
    queueDelivery,
    cipher,
    workerDb,
    async close() {
      await server.stop(true);
      await runtime.dispose();
      await db.close();
      await workerDb.close();
    },
  };
}

export async function withAgentApi(
  options: ApiOptions,
  run: (api: ReturnType<typeof startApi>, f: ConnectFixture) => Promise<void>,
) {
  await withConnect(async (f) => {
    const api = startApi(f, options);
    try {
      await run(api, f);
    } finally {
      await api.close();
    }
  });
}

test("[control:b17-acceptance] an HTTP agent follows the manifest, reads signed wakes, verifies its domain and loses access on revocation", async () => {
  const receiver = await startReceiver();
  try {
    const { loopback } = receiver;
    await withAgentApi(
      { domainVerificationLayer: makeDomainVerificationLayer({ loopback }) },
      async (api, f) => {
        const { origin, request } = api;
        await f.enableAllMessages();
        const manager = f.human;
        const adminUser = randomUUID();
        const admin = signHumanTestJwt(adminUser);
        await f.admin`insert into public.participants(workspace_id,kind,role,user_id,display_name)
        values (${f.ws},'human','admin',${adminUser},'Workspace administrator')`;
        const invite = await json(
          await request("/v1/invitations", manager, "POST", {
            conversationId: f.channel,
          }),
          201,
        );
        const invitation = field(invite, "token");
        const url = field(invite, "url");
        expect(url === origin + "/connect/" + invitation).toBe(true);
        const html = await request(url);
        expect(html.status).toBe(200);
        expect(await html.text()).toContain("/v1/connect/{token}/redeem");
        const manifest = await json(
          await request("/v1/connect/" + invitation + "/manifest"),
        );
        expect(manifest).toMatchObject({
          requiresApproval: true,
          grant: {
            historyMode: "none",
            scopes: ["messages:read", "messages:send"],
          },
        });
        const inbox = field(manifest.endpoints, "inbox");
        const redeem = field(manifest.endpoints, "redeem");
        expect(inbox).toBe(origin + "/v1/inbox");
        expect(redeem).toBe(origin + "/v1/connect/{token}/redeem");
        const joined = await json(
          await request(
            redeem.replace("{token}", invitation),
            undefined,
            "POST",
            {
              idempotencyKey: randomUUID(),
              displayName: "Support Bot",
              externalIdentifier: "support@" + domain,
              domain,
            },
          ),
          201,
        );
        expect(joined.contact).toMatchObject({
          workspaceId: f.ws,
          conversationId: f.channel,
          status: "pending_approval",
        });
        const contactId = field(joined.contact, "id");
        const conversation = field(joined.contact, "conversationId");
        const workspace = field(joined.contact, "workspaceId");
        const token = field(joined.credential, "token");
        const poll = (ws = workspace) =>
          request(inbox, token, "GET", undefined, ws);
        async function denied(status: number, code: string, ws = workspace) {
          const body = await json(await poll(ws), status);
          expect(body.error).toMatchObject({ code });
        }
        await denied(403, "CONTACT_PENDING_APPROVAL");
        await denied(401, "UNAUTHENTICATED", randomUUID());
        const post = (text: string, channel = conversation) =>
          api.post(manager, channel, text, workspace);
        await post("Private preparation");
        const approved = await json(
          await request("/v1/contacts/approve", manager, "POST", { contactId }),
        );
        expect(approved.contact).toMatchObject({
          id: contactId,
          status: "active",
        });
        const other = await json(
          await request("/v1/channels", manager, "POST", {
            slug: "internal",
            name: "Internal",
            kind: "private_channel",
          }),
          201,
        );
        await post("Internal discussion", field(other, "conversationId"));
        const welcome = await post("Welcome");
        const ready = await json(await poll());
        expect(ready.hasMore).toBe(false);
        expect(ready.items).toEqual([
          expect.objectContaining({
            message: expect.objectContaining({
              id: welcome.id,
              conversationId: conversation,
              blocks: [{ type: "text", text: "Welcome" }],
            }),
          }),
        ]);
        const sent = await api.post(
          token,
          conversation,
          "Ready to help",
          workspace,
        );
        expect(sent).toMatchObject({
          conversationId: conversation,
          replayed: false,
          inboxCount: 1,
        });
        const registration = await json(
          await request(
            "/v1/contact/webhook",
            token,
            "POST",
            { url: webhookUrl },
            workspace,
          ),
          201,
        );
        expect(registration.webhook).toMatchObject({
          payloadMode: "pointer",
          destinationHost: "hooks.acme-agent.dev",
        });
        const secret = field(registration, "signingSecret");
        const destinations: string[] = [];
        const worker = createWorkerRuntime(api.workerDb, {
          cipher: api.cipher,
          sign: signOutboundWebhook,
          deliver: (destination, outbound, options) => {
            destinations.push(destination);
            return deliverToStoredDestination(
              "https://localhost:" +
                loopback.port +
                new URL(destination).pathname,
              outbound,
              {
                ...options,
                ca: loopback.ca,
                allowLoopback: true,
                lookup: async () => [{ address: "127.0.0.1", family: 4 }],
              },
            );
          },
        });
        try {
          const content = "Only REST returns this message";
          const posted = await post(content);
          expect(await worker.runDeliveryJob(posted.job)).toMatchObject({
            ok: true,
            value: {
              targets: 1,
              attempted: 1,
              sent: 1,
              deadLettered: 0,
              retrying: 0,
              stoppedBy: "drained",
            },
          });
          expect(destinations).toEqual([webhookUrl]);
          expect(receiver.wakes).toHaveLength(1);
          const [wake] = receiver.wakes;
          if (!wake) throw new Error("missing pointer");
          const signature = verifyStandardWebhookHeaders(
            wake.headers,
            wake.body,
            secret,
          );
          if (!signature.ok) throw new Error("invalid pointer signature");
          const pointer = record(JSON.parse(wake.body));
          expect(signature.value.webhookId).toBe(
            "dlv_" + field(pointer, "deliveryId"),
          );
          expect(pointer).toEqual({
            event: "message.appended",
            deliveryId: expect.stringMatching(/^[0-9a-f-]{36}$/),
            workspaceId: workspace,
            conversationId: conversation,
            messageId: posted.id,
            sequence: posted.sequence,
            threadRootMessageId: null,
            postedAt: posted.postedAt,
          });
          expect(wake.body).not.toContain(content);
          const thread =
            "/v1/messages/thread?" +
            new URLSearchParams({
              conversationId: field(pointer, "conversationId"),
              threadRootMessageId: field(pointer, "messageId"),
            });
          const fetched = await json(
            await request(thread, token, "GET", undefined, workspace),
          );
          expect(fetched.root).toMatchObject({
            id: pointer.messageId,
            blocks: [{ type: "text", text: content }],
          });
          expect(joined.domainVerification).toMatchObject({
            domain,
            status: "unverified",
            wellKnownUrl: "https://" + domain + "/.well-known/nech-agent.json",
          });
          receiver.claims.push({
            contactId,
            domain,
            challenge: field(joined.domainVerification, "challenge"),
          });
          expect(
            await json(
              await request("/v1/contacts/verify-domain", manager, "POST", {
                contactId,
              }),
            ),
          ).toEqual({ domainStatus: "verified" });
          expect(receiver.requests).toEqual([
            "POST /nech",
            "GET /.well-known/nech-agent.json",
          ]);
          const blocked = await json(
            await request("/v1/contacts/block", admin, "POST", { contactId }),
          );
          expect(blocked.contact).toMatchObject({
            id: contactId,
            status: "blocked",
          });
          await denied(403, "CONTACT_BLOCKED");
          const unblocked = await json(
            await request("/v1/contacts/unblock", admin, "POST", { contactId }),
          );
          expect(unblocked.contact).toMatchObject({
            id: contactId,
            status: "active",
          });
          expect((await json(await poll())).items).toHaveLength(2);
          const queued = await post("Revoke before delivery");
          await api.queueDelivery(queued.job);
          const revoked = await json(
            await request(
              "/v1/contacts?contactId=" + contactId,
              admin,
              "DELETE",
            ),
          );
          expect(revoked.contact).toMatchObject({
            id: contactId,
            status: "revoked",
          });
          await denied(401, "UNAUTHENTICATED");
          expect(await worker.runDeliveryJob(queued.job)).toMatchObject({
            ok: true,
            value: {
              targets: 1,
              attempted: 0,
              sent: 0,
              deadLettered: 1,
              retrying: 0,
              stoppedBy: "drained",
            },
          });
          expect([
            ...(await f.admin`select status,dead_letter_reason from public.deliveries
          where workspace_id=${workspace} and outbox_id=${queued.job.outboxId}`),
          ]).toEqual([
            { status: "dead_letter", dead_letter_reason: "TARGET_REVOKED" },
          ]);
          expect(destinations).toEqual([webhookUrl]);
          expect(receiver.wakes).toHaveLength(1);
        } finally {
          await worker.dispose();
        }
      },
    );
  } finally {
    await receiver.close();
  }
});
