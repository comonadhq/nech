import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  ADAPTER_ACCOUNT_KEPT,
  ADAPTER_KIND_ACTIVE,
  TELEGRAM_REPLIES_OFF,
  TELEGRAM_TOKEN_REPLACED,
} from "@nech/contracts";
import { isRecord } from "@nech/runtime";
import {
  emailFixture as fixture,
  must,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { signHumanTestJwt } from "../../../packages/db/tests/test-env";
import { requestApproval } from "../../../packages/db/tests/b19-approvals-sql.test";
import {
  adapterApp,
  botToken,
  notice,
  provision,
  receiver,
} from "./b20-adapter-doors.test";

const BOT = "700100200300400";
type Answer = { status: number; body: string } | null;
const ok = (result: unknown): Answer => ({
  status: 200,
  body: JSON.stringify({ ok: true, result }),
});
const refused = (status: number): Answer => ({
  status,
  body: JSON.stringify({ ok: false, error_code: status, description: "No" }),
});

async function telegramDesk(
  f: Fixture,
  run: (desk: Awaited<ReturnType<typeof openDesk>>) => Promise<void>,
) {
  const desk = await openDesk(f);
  try {
    await run(desk);
  } finally {
    await desk.close();
  }
}
async function openDesk(f: Fixture) {
  const answers: {
    getMe: (account: string) => Answer | Promise<Answer>;
    setWebhook: (secret: string) => Answer | Promise<Answer>;
  } = {
    getMe: (account) =>
      ok({ id: Number(account), is_bot: true, username: "real_bot" }),
    setWebhook: () => ok(true),
  };
  const provider = await receiver(async (path, body) => {
    const input: unknown = JSON.parse(body);
    if (path.endsWith("/getMe"))
      return answers.getMe(/^\/bot(\d+):/.exec(path)?.[1] ?? "");
    if (path.endsWith("/setWebhook") && isRecord(input))
      return answers.setWebhook(String(input.secret_token));
    return ok(true);
  });
  const { app, runtime } = adapterApp(f, provider, {
    telegramOriginOverride: provider.url,
    providerCa: Buffer.from(provider.cert),
  });
  const adapter = async (kind: "email" | "telegram" = "telegram") =>
    must(
      await runtime.runSetAdapter(f.human, {
        adapterId: null,
        kind,
        expectedVersion: 0,
        settings: {
          displayName: "Team",
          ...(kind === "email"
            ? { emailFrom: "team@example.org", emailReplyDomain: "example.org" }
            : { telegramBotUsername: "typed_bot" }),
        },
      }),
    ).adapterId;
  const adapterId = await adapter();
  must(
    await runtime.runSetAdapterCredential(f.human, {
      adapterId,
      purpose: "reply_token_key",
      secret: randomUUID(),
    }),
  );
  const call = async (path: string, body: object, user: string = f.user) => {
    const response = await app.request(path, {
      method: "POST",
      headers: {
        authorization:
          "Bearer " + signHumanTestJwt(user, 3600, "ada@example.org"),
        "X-Nech-Workspace-Id": f.ws,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
    const answer: unknown = await response.json();
    if (!isRecord(answer)) throw Error("no answer");
    const error = isRecord(answer.error) ? answer.error : {};
    return {
      status: response.status,
      outcome: answer.outcome,
      code: error.code,
      message: error.message,
    };
  };
  const save = (
    secret: string,
    options: { id?: string; purpose?: string; user?: string } = {},
  ) =>
    call(
      "/v1/adapters/" + (options.id ?? adapterId) + "/credentials",
      { purpose: options.purpose ?? "telegram_bot_token", secret },
      options.user,
    );
  const calls = () =>
    provider.requests.map(({ path }, index) => ({
      method: path.split("/").at(-1),
      path,
      input: JSON.parse(provider.bodies[index] ?? "null"),
    }));
  const webhookToken = () =>
    String(
      calls().findLast(({ method }) => method === "setWebhook")?.input
        .secret_token,
    );
  let seq = 1;
  const update = async (secret: string, payload: object = {}) => {
    const response = await app.request("/adapters/telegram/" + adapterId, {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": secret },
      body: JSON.stringify({ update_id: seq++, ...payload }),
    });
    return response.status;
  };
  const message = (text: string, replyTo?: number) => ({
    message: {
      text,
      message_id: 9,
      chat: { id: 33, type: "private" },
      from: { id: 33 },
      ...(replyTo === undefined
        ? {}
        : { reply_to_message: { message_id: replyTo } }),
    },
  });
  const link = async () => {
    const { code } = must(
      await runtime.runCreateMyAdapterLinkCode(f.human, { adapterId }),
    );
    expect(await update(webhookToken(), message("/start " + code))).toBe(200);
    const live = must(
      await runtime.runListMyAdapterBindings(f.human, {}),
    ).bindings.find(({ status }) => status === "active");
    if (live === undefined) throw Error("no link");
    return live.bindingId;
  };
  const stored = async () => {
    const secrets =
      await f.admin`select id,purpose,version,provider_account from private.adapter_credentials where workspace_id=${f.ws} and revoked_at is null order by purpose`;
    const adapters =
      await f.admin`select id,version,telegram_bot_username,email_reply_domain,status from public.adapters where workspace_id=${f.ws} order by id`;
    const links =
      await f.admin`select id,status from public.adapter_bindings where workspace_id=${f.ws} order by id`;
    const events =
      await f.admin`select id from public.audit_events where workspace_id=${f.ws} order by id`;
    return [secrets, adapters, links, events].map((rows) =>
      rows.map((row) => ({ ...row })),
    );
  };
  return {
    app,
    adapterId,
    adapter,
    answers,
    call,
    calls,
    link,
    message,
    provider,
    runtime,
    save,
    stored,
    update,
    webhookToken,
    async close() {
      await provider.close();
      await runtime.dispose();
    },
  };
}

test("[control:adapter-made-token-door] Nech asks Telegram for the bot, makes the webhook token and gives Telegram its own address", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const token = botToken(BOT);
      expect(await desk.save(token)).toMatchObject({
        status: 200,
        outcome: "ok",
      });
      const secret = desk.webhookToken();
      expect(secret).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(desk.calls()).toEqual([
        { method: "getMe", path: "/bot" + token + "/getMe", input: {} },
        {
          method: "setWebhook",
          path: "/bot" + token + "/setWebhook",
          input: {
            url: "https://api.nech.ai/adapters/telegram/" + desk.adapterId,
            secret_token: secret,
            allowed_updates: ["message", "callback_query"],
          },
        },
      ]);
      const { adapters } = must(
        await desk.runtime.runListAvailableAdapters(f.human, {}),
      );
      expect(adapters[0]?.telegramBotUsername).toBe("real_bot");
      expect(await desk.update("a".repeat(43))).toBe(404);
      const binding = await desk.link();
      const { root } = await notice(f, desk.adapterId, binding, 33);
      expect(await desk.update(secret, desk.message("Answer", 43))).toBe(200);
      const replies =
        await f.admin`select blocks from public.messages where thread_root_message_id=${root}`;
      expect(replies.map(({ blocks }) => blocks)).toEqual([
        [{ type: "text", text: "Answer" }],
      ]);

      const trpc = await desk.call("/trpc/adapters.setCredential", {
        adapterId: desk.adapterId,
        purpose: "telegram_bot_token",
        secret: token,
      });
      expect(trpc.status).toBe(200);
      expect(desk.webhookToken()).not.toBe(secret);
      expect(await desk.update(secret)).toBe(404);
      expect(await desk.update(desk.webhookToken())).toBe(200);
    }),
  ));

test("[control:adapter-provider-calls-none] a call that cannot save a bot token starts no call to Telegram", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const member = randomUUID();
      await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${randomUUID()},${f.ws},'human','member',${member},'Member')`;
      const mail = await desk.adapter("email");
      const token = botToken(BOT);
      const before = await desk.stored();
      expect(await desk.save(token, { user: member })).toMatchObject({
        status: 403,
      });
      expect(await desk.save(token, { id: randomUUID() })).toMatchObject({
        status: 404,
        code: "ADAPTER_UNAVAILABLE",
      });
      expect(await desk.save(token, { id: mail })).toMatchObject({
        status: 400,
      });
      for (const malformed of [
        "111:x/../bot222:yyyyyyyyyyy",
        "111:" + "a".repeat(35) + "\n",
        " " + token,
        "bot" + token,
        "111" + "a".repeat(35),
        randomUUID(),
      ])
        expect(await desk.save(malformed)).toEqual({
          status: 400,
          outcome: undefined,
          code: "INVALID_INPUT",
          message:
            "A Telegram bot token has a number, a colon and a secret. Copy the whole token from BotFather.",
        });
      expect(
        await desk.save(randomUUID(), { purpose: "telegram_secret_token" }),
      ).toEqual({
        status: 400,
        outcome: undefined,
        code: "INVALID_INPUT",
        message:
          "Nech makes the webhook token of a Telegram bot. Save the bot token, and Nech gives Telegram a new webhook token.",
      });
      expect(desk.calls()).toEqual([]);
      expect(await desk.stored()).toEqual(before);
    }),
  ));

test("[control:adapter-provider-answers] a token that Telegram does not confirm changes nothing", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      await desk.link();
      const before = await desk.stored();
      const sent = desk.calls().length;
      const user = { id: Number(BOT), is_bot: true, username: "real_bot" };
      const cases: readonly [Answer, number][] = [
        [refused(401), 400],
        [refused(404), 400],
        [{ status: 401, body: "" }, 400],
        [refused(429), 503],
        [refused(500), 503],
        [{ status: 200, body: "{" }, 503],
        [{ status: 302, body: "" }, 503],
        [ok({ ...user, id: 7002 }), 503],
        [ok({ ...user, is_bot: false }), 503],
        [ok({ id: user.id, is_bot: true }), 503],
        [ok({ ...user, username: "abc" }), 503],
        [ok({ ...user, username: "a".repeat(33) }), 503],
        [null, 503],
      ];
      const outcomes = [];
      for (const [answer] of cases) {
        desk.answers.getMe = () => answer;
        outcomes.push((await desk.save(botToken(BOT))).status);
      }
      expect(outcomes).toEqual(cases.map(([, status]) => status));
      expect(await desk.stored()).toEqual(before);
      expect(
        desk
          .calls()
          .slice(sent)
          .map(({ method }) => method),
      ).toEqual(cases.map(() => "getMe"));
    }),
  ));

test("[control:adapter-bot-name-short] a bot with a username of 4 characters gets its replies", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      desk.answers.getMe = (account) =>
        ok({ id: Number(account), is_bot: true, username: "nech" });
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      const { adapters } = must(
        await desk.runtime.runListAvailableAdapters(f.human, {}),
      );
      expect(adapters[0]?.telegramBotUsername).toBe("nech");
      await desk.link();
    }),
  ));

test("[control:adapter-link-code-door] Nech makes a Link Code only for the bot whose name Telegram gave, and the code works only there", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const ask = () =>
        desk.call("/v1/me/adapters/" + desk.adapterId + "/link-code", {});
      const code = async () =>
        must(
          await desk.runtime.runCreateMyAdapterLinkCode(f.human, {
            adapterId: desk.adapterId,
          }),
        ).code;
      const start = (text: string) =>
        desk.update(desk.webhookToken(), desk.message("/start " + text));
      const live = async () =>
        must(
          await desk.runtime.runListMyAdapterBindings(f.human, {}),
        ).bindings.filter(({ status }) => status === "active").length;
      const missing = { status: 404, code: "ADAPTER_UNAVAILABLE" };
      expect(await ask()).toMatchObject(missing);
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      const earlier = await code();
      expect((await desk.save(botToken("7002"))).outcome).toBe("ok");
      expect(await start(earlier)).toBe(200);
      expect(await live()).toBe(0);
      expect(await start(await code())).toBe(200);
      expect(await live()).toBe(1);
      await f.admin`update private.adapter_credentials set revoked_at=now() where workspace_id=${f.ws} and purpose='telegram_secret_token'`;
      expect(await ask()).toMatchObject(missing);
    }),
  ));

test("[control:adapter-one-active-door] a second active Adapter of a kind gets an answer that says what to do", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const before = await desk.stored();
      expect(
        await desk.call("/v1/adapters", {
          adapterId: null,
          kind: "telegram",
          expectedVersion: 0,
          settings: { displayName: "Second", telegramBotUsername: "two_bot" },
        }),
      ).toMatchObject({
        status: 409,
        code: "CONFLICT",
        message: ADAPTER_KIND_ACTIVE,
      });
      expect(await desk.stored()).toEqual(before);
    }),
  ));

test("[control:adapter-one-account-bot-door] a new token of the same bot keeps each link, and a different bot gets a clear answer", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      const binding = await desk.link();
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      const before = await desk.stored();
      const sent = desk.calls().length;
      const kept = {
        status: 409,
        outcome: undefined,
        code: "CONFLICT",
        message: ADAPTER_ACCOUNT_KEPT,
      };
      expect(await desk.save(botToken("7002"))).toEqual(kept);
      expect(await desk.stored()).toEqual(before);
      expect(
        desk
          .calls()
          .slice(sent)
          .map(({ method }) => method),
      ).toEqual(["getMe"]);

      await f.admin`update private.adapter_credentials set provider_account=null where workspace_id=${f.ws} and purpose='telegram_bot_token'`;
      expect(await desk.save(botToken("7002"))).toEqual(kept);
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      await f.admin`update private.adapter_credentials set provider_account=null,key_id='lost' where workspace_id=${f.ws} and purpose='telegram_bot_token' and revoked_at is null`;
      expect(await desk.save(botToken(BOT))).toEqual(kept);

      must(
        await desk.runtime.runRevokeAdapterBinding(f.human, {
          bindingId: binding,
        }),
      );
      expect((await desk.save(botToken("7002"))).outcome).toBe("ok");
    }),
  ));

test("[control:adapter-one-account-mail-door] a mail Adapter with linked persons keeps its key and its reply domain, and turns off at once", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const mail = await provision(f, "email", desk.runtime);
      must(
        await desk.runtime.runBindMyEmailAdapter(f.human, {
          adapterId: mail.adapterId,
          email: "ada@example.org",
        }),
      );
      const before = await desk.stored();
      const settings = {
        displayName: "Team",
        emailFrom: "team@example.org",
        emailReplyDomain: "example.net",
      };
      const edit = (expectedVersion: number, extra: object = {}) =>
        desk.call("/v1/adapters", {
          adapterId: mail.adapterId,
          kind: "email",
          expectedVersion,
          settings: { ...settings, ...extra },
        });
      const kept = {
        status: 409,
        code: "CONFLICT",
        message: ADAPTER_ACCOUNT_KEPT,
      };
      expect(
        await desk.save(randomUUID(), {
          id: mail.adapterId,
          purpose: "resend_api_key",
        }),
      ).toMatchObject(kept);
      expect(await edit(1)).toMatchObject(kept);
      expect(await edit(9)).toMatchObject({
        status: 409,
        code: "IDEMPOTENCY_CONFLICT",
      });
      expect(await desk.stored()).toEqual(before);
      expect(
        (
          await desk.save(randomUUID(), {
            id: mail.adapterId,
            purpose: "reply_token_key",
          })
        ).outcome,
      ).toBe("ok");
      expect((await edit(1, { status: "disabled" })).status).toBe(200);
      expect(
        (
          await f.admin`select status from public.adapter_bindings where workspace_id=${f.ws}`
        )[0]?.status,
      ).toBe("revoked");
    }),
  ));

test("[control:adapter-replies-second-save] when Telegram does not take the address, a second save starts the replies", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      const earlier = desk.webhookToken();
      const binding = await desk.link();
      const { root } = await notice(f, desk.adapterId, binding, 33);
      const replies = async () =>
        (
          await f.admin`select id from public.messages where thread_root_message_id=${root}`
        ).length;
      const next = botToken(BOT);
      for (const answer of [refused(400), ok(false), null]) {
        desk.answers.setWebhook = () => answer;
        expect(await desk.save(next)).toMatchObject({
          status: 200,
          outcome: TELEGRAM_REPLIES_OFF,
        });
      }
      expect(await desk.update(earlier, desk.message("Early", 43))).toBe(404);
      expect(await replies()).toBe(0);
      desk.answers.setWebhook = () => ok(true);
      expect((await desk.save(next)).outcome).toBe("ok");
      expect(
        await desk.update(desk.webhookToken(), desk.message("Answer", 43)),
      ).toBe(200);
      expect(await replies()).toBe(1);
    }),
  ));

test(
  "[control:adapter-silent-provider] an admin gets the answer about the replies within 8 seconds when Telegram stays silent",
  () =>
    fixture((f) =>
      telegramDesk(f, async (desk) => {
        const silent = Promise.withResolvers<Answer>();
        const { getMe, setWebhook } = desk.answers;
        desk.answers.getMe = async (account) => {
          if (account !== BOT) return silent.promise;
          await Bun.sleep(2_000);
          return getMe(account);
        };
        desk.answers.setWebhook = () => silent.promise;
        const started = Date.now();
        const [unknown, saved] = await Promise.all([
          desk.save(botToken("7002")),
          desk.save(botToken(BOT)),
        ]);
        const waited = Date.now() - started;
        silent.resolve(null);
        expect(unknown.status).toBe(503);
        expect(saved).toMatchObject({
          status: 200,
          outcome: TELEGRAM_REPLIES_OFF,
        });
        expect(waited).toBeLessThan(8_000);
        const [secrets] = await desk.stored();
        expect(
          secrets?.map(({ provider_account }) => provider_account),
        ).toEqual([null, BOT, BOT]);
        desk.answers.setWebhook = setWebhook;
        expect((await desk.save(botToken(BOT))).outcome).toBe("ok");
      }),
    ),
  30_000,
);

test("[control:adapter-replies-newer-save] a save that ends after a newer one asks the admin to look at the bot name first", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      for (const newerBot of [BOT, "7002"]) {
        const newer = Promise.withResolvers<void>();
        const started = Promise.withResolvers<void>();
        let first = true;
        desk.answers.setWebhook = async () => {
          if (first) {
            first = false;
            started.resolve();
            await newer.promise;
          }
          return ok(true);
        };
        const slow = desk.save(botToken(BOT));
        await started.promise;
        expect((await desk.save(botToken(newerBot))).outcome).toBe("ok");
        newer.resolve();
        expect((await slow).outcome).toBe(TELEGRAM_TOKEN_REPLACED);
      }
    }),
  ));

test("[control:adapter-provider-calls-order] Telegram gets no address when Nech cannot save the token", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const scheduled = await f.tenant(
        (tx) =>
          tx`select outcome from private.request_workspace_deletion_in_tx()`,
      );
      expect(scheduled[0]?.outcome).toBe("scheduled");
      const before = await desk.stored();
      expect((await desk.save(botToken(BOT))).status).toBe(402);
      expect(desk.calls().map(({ method }) => method)).toEqual(["getMe"]);
      expect(await desk.stored()).toEqual(before);
    }),
  ));

test("[control:adapter-made-token-absent] an Adapter with no webhook token from Nech accepts no update, and a new save starts them", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const token = botToken(BOT);
      expect((await desk.save(token)).outcome).toBe("ok");
      const binding = await desk.link();
      const { principal } = await f.joinContact();
      const approval = await f.tenant(
        (tx) => requestApproval(tx, f, randomUUID()),
        principal,
      );
      await notice(f, desk.adapterId, binding, 33, approval);
      const typed = desk.webhookToken();
      await f.admin`update private.adapter_credentials set revoked_at=now() where workspace_id=${f.ws} and purpose='telegram_secret_token'`;
      const status = async () =>
        (
          await f.admin`select status from public.approvals where id=${approval.approval_id}`
        )[0]?.status;
      const decide = desk.message("/approve", 44);
      expect(await desk.update(typed, decide)).toBe(404);
      expect(await status()).toBe("pending");
      expect((await desk.save(token)).outcome).toBe("ok");
      expect(await desk.update(desk.webhookToken(), decide)).toBe(200);
      expect(await status()).toBe("approved");
    }),
  ));

test("[control:adapter-audit-list] the Audit Event list has each change of an Adapter and no secret, address or Telegram id", () =>
  fixture((f) =>
    telegramDesk(f, async (desk) => {
      const token = botToken(BOT);
      await desk.save(token);
      await desk.link();
      const mail = await provision(f, "email", desk.runtime);
      must(
        await desk.runtime.runBindMyEmailAdapter(f.human, {
          adapterId: mail.adapterId,
          email: "ada@example.org",
        }),
      );
      await desk.call("/v1/adapters", {
        adapterId: mail.adapterId,
        kind: "email",
        expectedVersion: 1,
        settings: { displayName: "Post", status: "disabled" },
      });
      await desk.call("/v1/adapters", {
        adapterId: mail.adapterId,
        kind: "email",
        expectedVersion: 2,
        settings: { displayName: "Post", status: "active" },
      });
      const { bindings } = must(
        await desk.runtime.runListMyAdapterBindings(f.human, {}),
      );
      for (const { bindingId } of bindings)
        must(
          await desk.runtime.runRevokeMyAdapterBinding(f.human, { bindingId }),
        );
      const found = [];
      for (const [eventType, count] of [
        ["adapter.created", 2],
        ["adapter.updated", 2],
        ["adapter.disabled", 1],
        ["adapter.enabled", 1],
        ["adapter_credential.set", 6],
        ["adapter_binding.created", 2],
        ["adapter_binding.revoked", 2],
      ] as const) {
        const response = await desk.app.request(
          "/v1/audit?limit=50&eventType=" + eventType,
          {
            headers: {
              authorization:
                "Bearer " + signHumanTestJwt(f.user, 3600, "ada@example.org"),
              "X-Nech-Workspace-Id": f.ws,
            },
          },
        );
        expect(response.status).toBe(200);
        const raw = await response.text();
        const body: unknown = JSON.parse(raw);
        if (!isRecord(body) || !Array.isArray(body.events))
          throw Error("no events");
        found.push([eventType, body.events.length]);
        expect(body.events).toHaveLength(count);
        for (const event of body.events)
          expect(event).toMatchObject({ actorParticipantId: f.owner });
        for (const hidden of [
          token,
          BOT,
          desk.webhookToken(),
          mail.token,
          mail.key,
          mail.secret,
          "ada@example.org",
          "real_bot",
        ])
          expect(raw).not.toContain(hidden);
      }
      expect(found).toHaveLength(7);
    }),
  ));
