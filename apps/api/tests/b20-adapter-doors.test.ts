import { StorageUnavailable } from "@nech/domain";
import { expect, test } from "bun:test";
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import {
  createSecretCipher,
  authenticateAdapterSender,
  parseAdapterId,
} from "@nech/auth";
import {
  createPgAdapterLookupStore,
  createPgCredentialLookupStore,
  createRlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type ProviderSend,
  type TelegramProviderOptions,
} from "@nech/runtime";
import {
  emailFixture as fixture,
  fixture as workspaceFixture,
  must,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import {
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "../../../packages/db/tests/test-env";
import { createApiApp } from "../src/main";
import { createAppRouter, listProjectedDoors } from "../src/router";
import { extractApiErrorSpec } from "../src/errors";
export function botToken(account = String(randomInt(1, 2 ** 40))) {
  return account + ":" + randomBytes(26).toString("base64url");
}
const webhookTokens = new Map<string, string>();
export const localTelegram: ProviderSend = async (_origin, { path, body }) => {
  const input: unknown = JSON.parse(String(body));
  if (path.endsWith("/setWebhook") && isRecord(input))
    webhookTokens.set(
      String(input.url).split("/").at(-1) ?? "",
      String(input.secret_token),
    );
  const result = path.endsWith("/getMe")
    ? {
        id: Number(/^\/bot(\d+):/.exec(path)?.[1]),
        is_bot: true,
        username: "team_bot",
      }
    : true;
  return {
    status: 200,
    headers: {},
    body: Buffer.from(JSON.stringify({ ok: true, result })),
  };
};
export function adapterApp(
  f: Fixture,
  provider?: { url: string; cert: string },
  telegram: TelegramProviderOptions = { providerSend: localTelegram },
) {
  const secretCipher = createSecretCipher({
    activeKeyId: "test",
    keys: new Map([["test", randomBytes(32)]]),
  });
  const runtime = createProcessRuntime(
    createRlsProcessLayer(f.db, { secretCipher, telegram }),
  );
  const fault: { mode: "auth" | "db" | "storage" | "none" } = { mode: "none" };
  const store = createPgAdapterLookupStore(f.db);
  const app = createApiApp({
    adapterLookupStore: {
      ...store,
      async resolveAdapterSender(id, sender) {
        if (fault.mode === "auth")
          return {
            ok: false,
            error: { _tag: "AuthUnavailable", reason: "offline" },
          };
        if (fault.mode === "db") throw Error("offline");
        return store.resolveAdapterSender(id, sender);
      },
    },
    runtime: {
      ...runtime,
      async runPostMessage(...args) {
        if (fault.mode === "storage")
          return {
            ok: false,
            error: new StorageUnavailable({ reason: "offline" }),
          };
        return runtime.runPostMessage(...args);
      },
    },
    adapterDb: f.db,
    secretCipher,
    lookupStore: createPgCredentialLookupStore(f.db),
    jwtVerifier: createTestHumanJwtVerifier(),
    ...(provider
      ? {
          resendOriginOverride: provider.url,
          telegramOriginOverride: provider.url,
          providerCa: Buffer.from(provider.cert),
        }
      : {}),
  });
  return { app, runtime, secretCipher, fault };
}
export async function provision(
  f: Fixture,
  kind: "email" | "telegram",
  runtime: ReturnType<typeof createProcessRuntime>,
) {
  const settings =
    kind === "email"
      ? { emailFrom: "team@example.org", emailReplyDomain: "example.org" }
      : { telegramBotUsername: "team_bot" };
  const { adapterId } = must(
    await runtime.runSetAdapter(f.human, {
      adapterId: null,
      kind,
      expectedVersion: 0,
      settings: { displayName: "Team", ...settings },
    }),
  );
  const key = randomUUID(),
    token = kind === "email" ? randomUUID() : botToken(),
    signing = "whsec_" + randomBytes(32).toString("base64");
  const secrets =
    kind === "email"
      ? [
          ["reply_token_key", key],
          ["resend_api_key", token],
          ["resend_webhook_secret", signing],
        ]
      : [
          ["reply_token_key", key],
          ["telegram_bot_token", token],
        ];
  for (const [purpose, value] of secrets) {
    expect(
      must(
        await runtime.runSetAdapterCredential(f.human, {
          adapterId,
          purpose,
          secret: value,
        }),
      ),
    ).toEqual({ outcome: "ok" });
  }
  const secret = kind === "email" ? signing : webhookTokens.get(adapterId);
  if (secret === undefined) throw Error("Telegram got no webhook token");
  return { adapterId, key, token, secret };
}
export async function notice(
  f: Fixture,
  id: string,
  binding: string,
  chat: number | null = null,
  approval?: { approval_id: string; message_id: string; outbox_id: string },
) {
  const message = approval
    ? { id: approval.message_id, outbox: approval.outbox_id }
    : await f.post();
  const delivery = randomUUID();
  await f.admin`insert into public.adapter_deliveries(id,workspace_id,adapter_id,binding_id,participant_id,conversation_id,message_id,outbox_id,purpose,approval_id,next_attempt_at,expires_at,status,sent_at,provider_message_id,provider_chat_id) values (${delivery},${f.ws},${id},${binding},${f.owner},${f.conv},${message.id},${message.outbox},${approval ? "approval_request" : "message"},${approval?.approval_id ?? null},now(),now()+interval '1 hour','sent',now(),${approval ? "44" : "43"},${chat})`;
  return { delivery, root: message.id };
}
test("[control:b20-adapter-doors] JWT owners manage adapters and linked humans cannot use privileged doors", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const member = randomUUID();
      await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${randomUUID()},${f.ws},'human','member',${member},'Member')`;
      const request = (path: string, body?: object, user = f.user) =>
        app.request(path, {
          headers: {
            authorization:
              "Bearer " + signHumanTestJwt(user, 3600, "ada@example.org"),
            "X-Nech-Workspace-Id": f.ws,
            "content-type": "application/json",
          },
          ...(body ? { method: "POST", body: JSON.stringify(body) } : {}),
        });
      expect((await request("/v1/adapters", undefined, member)).status).toBe(
        403,
      );
      for (const trpc of [false, true]) {
        const call = async (
          name: string,
          path: string,
          body?: object,
          ids: Record<string, string> = {},
        ) => {
          const input = trpc ? { ...body, ...ids } : body;
          const response = await request(
            trpc
              ? "/trpc/adapters." +
                  name +
                  (body
                    ? ""
                    : "?input=" + encodeURIComponent(JSON.stringify(input)))
              : "/v1/" + path,
            body ? input : undefined,
          );
          const raw: unknown = await response.json();
          expect(response.status, JSON.stringify(raw)).toBe(200);
          if (name === "createLinkCode")
            expect(response.headers.get("cache-control")).toContain("no-store");
          const value =
            trpc && isRecord(raw) && isRecord(raw.result)
              ? raw.result.data
              : raw;
          if (!isRecord(value)) throw Error(name);
          return value;
        };
        const settings = {
          displayName: "Email",
          emailFrom: "team@example.org",
          emailReplyDomain: "example.org",
        };
        const { adapterId } = await call("set", "adapters", {
          adapterId: null,
          kind: "email",
          expectedVersion: 0,
          settings,
        });
        if (typeof adapterId !== "string") throw Error("adapter missing");
        if (!trpc) {
          const set = {
            adapterId,
            kind: "email",
            expectedVersion: 1,
            settings,
          };
          const probes: [string, object][] = [
            ...["a\0b", "\ud800"].map((displayName): [string, object] => [
              "adapters",
              { ...set, settings: { ...settings, displayName } },
            ]),
            ["adapters", { ...set, expectedVersion: 2147483648 }],
            [
              "adapters/" + adapterId + "/credentials",
              { purpose: "reply_token_key", secret: "abc" },
            ],
            [
              "me/adapters/" + adapterId + "/email-binding",
              { email: "ada\0@example.org" },
            ],
          ];
          const outcomes = [];
          for (const [path, body] of probes) {
            const res = await request("/v1/" + path, body);
            outcomes.push([
              res.status,
              (await res.text()).includes("INVALID_INPUT"),
            ]);
          }
          expect(outcomes).toEqual(probes.map(() => [400, true]));
        }
        expect((await call("list", "adapters")).adapters).toBeArray();
        await call(
          "setCredential",
          "adapters/" + adapterId + "/credentials",
          { purpose: "resend_api_key", secret: randomUUID() },
          { adapterId },
        );
        const bind = () =>
          call(
            "bindEmail",
            "me/adapters/" + adapterId + "/email-binding",
            { email: "ada@example.org" },
            { adapterId },
          );
        const { bindingId } = await bind();
        if (typeof bindingId !== "string") throw Error("binding missing");
        expect(
          (
            await call(
              "listBindings",
              "adapters/" + adapterId + "/bindings",
              undefined,
              { adapterId },
            )
          ).bindings,
        ).toHaveLength(1);
        expect(
          (await call("listMine", "me/adapter-bindings")).bindings,
        ).toBeArray();
        const actor = must(
          await authenticateAdapterSender(
            createPgAdapterLookupStore(f.db),
            must(parseAdapterId(adapterId)),
            { kind: "email", email: "ada@example.org" },
          ),
        );
        for (const door of listProjectedDoors(createAppRouter())) {
          if (door.procedurePath.startsWith("adapters."))
            expect("mcp" in door.meta).toBe(false);
          if (
            door.meta.access !== "workspace-admin" &&
            door.meta.access !== "human"
          )
            continue;
          const status = await door
            .invoke(
              { auth: { authenticated: true, principal: actor }, runtime },
              {},
            )
            .then(
              () => 200,
              (error) => extractApiErrorSpec(error).httpStatus,
            );
          expect(status, door.procedurePath).toBe(403);
        }
        await call(
          "revokeMine",
          "me/adapter-bindings/" + bindingId + "/revoke",
          {},
          { bindingId },
        );
        const second = await bind();
        if (typeof second.bindingId !== "string")
          throw Error("binding missing");
        await call(
          "revokeBinding",
          "adapter-bindings/" + second.bindingId + "/revoke",
          {},
          { bindingId: second.bindingId },
        );
        const tg = await provision(f, "telegram", runtime);
        expect(
          (
            await call(
              "createLinkCode",
              "me/adapters/" + tg.adapterId + "/link-code",
              {},
              { adapterId: tg.adapterId },
            )
          ).code,
        ).toBeString();
        await call("set", "adapters", {
          adapterId,
          kind: "email",
          expectedVersion: 1,
          settings: { ...settings, status: "disabled" },
        });
        await call("set", "adapters", {
          adapterId: tg.adapterId,
          kind: "telegram",
          expectedVersion: 1,
          settings: {
            displayName: "Team",
            telegramBotUsername: "team_bot",
            status: "disabled",
          },
        });
      }
    } finally {
      await runtime.dispose();
    }
  }));

import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
export async function receiver(
  answer?: (
    path: string,
    body: string,
  ) => Promise<{ status: number; body: string } | null>,
) {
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
  const requests: { path: string; key: string | undefined }[] = [];
  const reply = { status: 200, body: JSON.stringify({ ok: true }) };
  const server = createServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", async () => {
      const path = req.url ?? "";
      const body = Buffer.concat(chunks).toString();
      bodies.push(body);
      requests.push({ path, key: req.headers["idempotency-key"]?.toString() });
      const next = answer === undefined ? reply : await answer(path, body);
      if (next === null) {
        req.socket.destroy();
        return;
      }
      res.writeHead(next.status);
      res.end(next.body);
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
    requests,
    reply,
    url: "https://localhost:" + addr.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

export async function limits(f: Fixture, kind: "email" | "telegram") {
  const { app, runtime } = adapterApp(f);
  try {
    const path = "/adapters/" + kind + "/";
    const send = (id: string, body: string) =>
      app.request(path + id, { method: "POST", body });
    const id = randomUUID();
    expect((await send(id, "é".repeat(32769))).status).toBe(413);
    const missing = await send(id, "é".repeat(32768));
    expect(missing.status).toBe(404);
    expect(missing.headers.get("cache-control")).toBe("no-store");
    const unknown = await missing.text();
    expect(unknown).toContain("ADAPTER_UNAVAILABLE");
    const active = await provision(f, kind, runtime);
    const uniform = async () => {
      const response = await send(active.adapterId, "{}");
      expect([
        response.status,
        response.headers.get("cache-control"),
        await response.text(),
      ]).toEqual([404, "no-store", unknown]);
    };
    await uniform();
    await f.admin`update public.adapters set status='disabled',disabled_at=now() where id=${active.adapterId}`;
    await uniform();
    for (let i = 2; i < 120; i++)
      expect(await (await send(id, "{}")).text()).toBe(unknown);
    expect((await send(id, "{}")).status).toBe(429);
    expect((await send(randomUUID(), "{}")).status).toBe(404);
  } finally {
    await runtime.dispose();
  }
}

test("SQL and HTTP require a confirmed account address", () =>
  fixture(async (f) => {
    const { app, runtime } = adapterApp(f);
    try {
      const { adapterId } = await provision(f, "email", runtime);
      await f.admin`update auth.users set email_confirmed_at=null where id=${f.user}`;
      const results: [unknown, number][] = [];
      const bind = async (email = "ada@example.org") => {
        const sql = await f.tenant(
          async (tx) =>
            tx`select outcome from private.bind_adapter_email_in_tx(${adapterId},${email})`,
        );
        const response = await app.request(
          "/v1/me/adapters/" + adapterId + "/email-binding",
          {
            method: "POST",
            headers: {
              authorization:
                "Bearer " + signHumanTestJwt(f.user, 3600, "ada@example.org"),
              "X-Nech-Workspace-Id": f.ws,
              "content-type": "application/json",
            },
            body: JSON.stringify({ email }),
          },
        );
        results.push([sql[0]?.outcome, response.status]);
      };
      await bind("ceo-victim@other-company.test");
      await bind();
      await f.admin`update auth.users set email_confirmed_at=now(),confirmation_sent_at=null, invited_at=null,email_change_sent_at=null,is_sso_user=false where id=${f.user}`;
      await bind();
      await f.admin`update auth.users set confirmation_sent_at=email_confirmed_at,banned_until=now()+interval '1 hour' where id=${f.user}`;
      await bind();
      await f.admin`update auth.users set banned_until=null,deleted_at=now() where id=${f.user}`;
      await bind();
      await f.admin`update auth.users set deleted_at=null where id=${f.user}`;
      await bind();
      expect(results).toEqual([
        ["forbidden", 403],
        ["forbidden", 403],
        ["forbidden", 403],
        ["forbidden", 403],
        ["forbidden", 403],
        ["ok", 200],
      ]);
    } finally {
      await runtime.dispose();
    }
  }));

test("One IP limits unauthenticated probes to 240 per minute without starving valid multi-tenant webhooks", () =>
  workspaceFixture((a) =>
    workspaceFixture((b) =>
      workspaceFixture(async (c) => {
        const { app, runtime, secretCipher } = adapterApp(a);
        const runtimeB = createProcessRuntime(
          createRlsProcessLayer(b.db, {
            secretCipher,
            telegram: { providerSend: localTelegram },
          }),
        );
        const runtimeC = createProcessRuntime(
          createRlsProcessLayer(c.db, {
            secretCipher,
            telegram: { providerSend: localTelegram },
          }),
        );
        try {
          const [adapterA, adapterB, adapterC] = await Promise.all([
            provision(a, "telegram", runtime),
            provision(b, "telegram", runtimeB),
            provision(c, "telegram", runtimeC),
          ]);
          const sharedIp = { remoteAddress: "149.154.167.220" };
          let updateId = 1;
          const sendSigned = (adapter: { adapterId: string; secret: string }) =>
            app.request(
              "/adapters/telegram/" + adapter.adapterId,
              {
                method: "POST",
                headers: {
                  "x-telegram-bot-api-secret-token": adapter.secret,
                  "content-type": "application/json",
                },
                body: JSON.stringify({ update_id: updateId++ }),
              },
              sharedIp,
            );
          expect((await sendSigned(adapterB)).status).toBe(200);
          for (let i = 0; i < 119; i++)
            expect((await sendSigned(adapterA)).status).toBe(200);
          for (let i = 0; i < 120; i++)
            expect((await sendSigned(adapterC)).status).toBe(200);
          expect((await sendSigned(adapterB)).status).toBe(200);
          const sharedPoisonedIp = { remoteAddress: "149.154.167.221" };
          expect(
            (
              await app.request(
                "/adapters/telegram/" + adapterB.adapterId,
                {
                  method: "POST",
                  headers: {
                    "x-telegram-bot-api-secret-token": adapterB.secret,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({ update_id: updateId++ }),
                },
                sharedPoisonedIp,
              )
            ).status,
          ).toBe(200);
          const unknownA = randomUUID(),
            unknownB = randomUUID();
          for (let i = 0; i < 120; i++)
            expect(
              (
                await app.request(
                  "/adapters/telegram/" + unknownA,
                  { method: "POST", body: "{}" },
                  sharedPoisonedIp,
                )
              ).status,
            ).toBe(404);
          for (let i = 0; i < 120; i++)
            expect(
              (
                await app.request(
                  "/adapters/telegram/" + unknownB,
                  { method: "POST", body: "{}" },
                  sharedPoisonedIp,
                )
              ).status,
            ).toBe(404);
          expect(
            (
              await app.request(
                "/adapters/telegram/" + randomUUID(),
                { method: "POST", body: "{}" },
                sharedPoisonedIp,
              )
            ).status,
          ).toBe(429);
          expect(
            (
              await app.request(
                "/adapters/telegram/" + adapterB.adapterId,
                {
                  method: "POST",
                  headers: { "x-telegram-bot-api-secret-token": "wrong" },
                  body: "{}",
                },
                sharedPoisonedIp,
              )
            ).status,
          ).toBe(429);
          expect(
            (
              await app.request(
                "/adapters/telegram/" + adapterB.adapterId,
                {
                  method: "POST",
                  headers: {
                    "x-telegram-bot-api-secret-token": adapterB.secret,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({ update_id: updateId++ }),
                },
                sharedPoisonedIp,
              )
            ).status,
          ).toBe(200);
          const evictIp = { remoteAddress: "203.0.113.88" };
          for (let i = 0; i < 120; i++)
            expect(
              (
                await app.request(
                  "/adapters/telegram/" + adapterB.adapterId,
                  {
                    method: "POST",
                    headers: {
                      "x-telegram-bot-api-secret-token": adapterB.secret,
                      "content-type": "application/json",
                    },
                    body: JSON.stringify({ update_id: updateId++ }),
                  },
                  evictIp,
                )
              ).status,
            ).toBe(200);
          expect(
            (
              await app.request(
                "/adapters/telegram/" + adapterB.adapterId,
                {
                  method: "POST",
                  headers: {
                    "x-telegram-bot-api-secret-token": adapterB.secret,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({ update_id: updateId++ }),
                },
                evictIp,
              )
            ).status,
          ).toBe(429);
          for (let i = 0; i < 4100; i++)
            await app.request(
              "/adapters/telegram/" + randomUUID(),
              { method: "POST", body: "{}" },
              evictIp,
            );
          expect(
            (
              await app.request(
                "/adapters/telegram/" + adapterB.adapterId,
                {
                  method: "POST",
                  headers: {
                    "x-telegram-bot-api-secret-token": adapterB.secret,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({ update_id: updateId++ }),
                },
                evictIp,
              )
            ).status,
          ).toBe(429);
          const offlineDb = createRlsDb({
            connectionString: "postgresql://127.0.0.1:1/invalid",
            max: 1,
          });
          const offlineApp = createApiApp({
            runtime,
            adapterDb: offlineDb,
            secretCipher,
            lookupStore: createPgCredentialLookupStore(a.db),
            jwtVerifier: createTestHumanJwtVerifier(),
          });
          try {
            const sprayIp = { remoteAddress: "203.0.113.77" };
            for (let i = 0; i < 240; i++)
              expect(
                (
                  await offlineApp.request(
                    "/adapters/telegram/not-a-uuid-" + i,
                    { method: "POST", body: "{}" },
                    sprayIp,
                  )
                ).status,
              ).toBe(404);
            for (let i = 0; i < 50; i++)
              expect(
                (
                  await offlineApp.request(
                    "/adapters/telegram/" + randomUUID(),
                    { method: "POST", body: "{}" },
                    sprayIp,
                  )
                ).status,
              ).toBe(429);
          } finally {
            await offlineDb.close();
          }
          const probeIp = { remoteAddress: "198.51.100.7" };
          const post = (kind: string) =>
            app.request(
              "/adapters/" + kind + "/" + randomUUID(),
              { method: "POST", body: "{}" },
              probeIp,
            );
          for (let i = 0; i < 240; i++)
            expect(
              (await post(i % 2 === 0 ? "email" : "telegram")).status,
            ).toBe(404);
          expect((await post("email")).status).toBe(429);
          let decrypts = 0;
          const countedApp = createApiApp({
            runtime,
            adapterDb: a.db,
            secretCipher: {
              ...secretCipher,
              openAdapter(envelope, aad) {
                decrypts += 1;
                return secretCipher.openAdapter(envelope, aad);
              },
            },
            lookupStore: createPgCredentialLookupStore(a.db),
            jwtVerifier: createTestHumanJwtVerifier(),
          });
          const verifiedProbeIp = { remoteAddress: "203.0.113.90" };
          expect(
            (
              await countedApp.request(
                "/adapters/telegram/" + adapterA.adapterId,
                {
                  method: "POST",
                  headers: {
                    "x-telegram-bot-api-secret-token": adapterA.secret,
                    "content-type": "application/json",
                  },
                  body: JSON.stringify({ update_id: updateId++ }),
                },
                verifiedProbeIp,
              )
            ).status,
          ).toBe(200);
          const secretsPerLookup = decrypts;
          expect(secretsPerLookup).toBeGreaterThan(0);
          decrypts = 0;
          for (let i = 0; i < 120; i++)
            expect(
              (
                await countedApp.request(
                  "/adapters/telegram/" + adapterA.adapterId,
                  {
                    method: "POST",
                    headers: { "x-telegram-bot-api-secret-token": "wrong" },
                    body: "{}",
                  },
                  verifiedProbeIp,
                )
              ).status,
            ).toBe(404);
          expect(decrypts).toBe(120 * secretsPerLookup);
          for (let i = 0; i < 30; i++) {
            const denied = await countedApp.request(
              "/adapters/telegram/" + adapterA.adapterId,
              {
                method: "POST",
                headers: { "x-telegram-bot-api-secret-token": "wrong" },
                body: "{}",
              },
              verifiedProbeIp,
            );
            expect(denied.status).toBe(429);
            expect(denied.headers.get("retry-after")).toBeTruthy();
          }
          expect(decrypts).toBe(120 * secretsPerLookup);
          decrypts = 0;
          const parallelAdapterIp = { remoteAddress: "203.0.113.92" };
          const parallelStatuses = await Promise.all(
            Array.from(
              { length: 200 },
              async () =>
                (
                  await countedApp.request(
                    "/adapters/telegram/" + adapterA.adapterId,
                    {
                      method: "POST",
                      headers: { "x-telegram-bot-api-secret-token": "wrong" },
                      body: "{}",
                    },
                    parallelAdapterIp,
                  )
                ).status,
            ),
          );
          expect(parallelStatuses.filter((s) => s === 404)).toHaveLength(120);
          expect(parallelStatuses.filter((s) => s === 429)).toHaveLength(80);
          expect(decrypts).toBe(120 * secretsPerLookup);
          const parallelIp = { remoteAddress: "203.0.113.93" };
          const parallelIpStatuses = await Promise.all(
            Array.from(
              { length: 300 },
              async (_, i) =>
                (
                  await app.request(
                    "/adapters/telegram/not-a-uuid-parallel-" + i,
                    { method: "POST", body: "{}" },
                    parallelIp,
                  )
                ).status,
            ),
          );
          expect(parallelIpStatuses.filter((s) => s === 404)).toHaveLength(240);
          expect(parallelIpStatuses.filter((s) => s === 429)).toHaveLength(60);
        } finally {
          await Promise.all([
            runtime.dispose(),
            runtimeB.dispose(),
            runtimeC.dispose(),
          ]);
        }
      }),
    ),
  ));
