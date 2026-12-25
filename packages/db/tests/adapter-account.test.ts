import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { createSecretCipher, parseAdapterId } from "@nech/auth";
import { resealAdapterCredential } from "../src/adapters";
import { claimDelivery, delivery, telegram } from "./b20-adapters-sql.test";
import {
  emailFixture as fixture,
  first,
  hash,
  must,
  type Fixture,
} from "./b17-schema-counts.test";
import { withMigrationDatabase } from "./support/temp-db";
import { saveSecret, saveTelegramBot } from "./support/adapter-secrets";

const MIGRATION = "20270107000100_adapter_account.sql";
const MAIL = {
  displayName: "Mail",
  emailFrom: "team@example.org",
  emailReplyDomain: "example.org",
};

async function setAdapter(
  f: Fixture,
  adapter: string | null,
  kind: "email" | "telegram",
  version: number,
  settings: object,
) {
  return f.tenant(async (tx) =>
    first(
      await tx<
        { outcome: string; adapter_id: string | null; version: number | null }[]
      >`select outcome,adapter_id,version from private.set_adapter_in_tx(${adapter},${kind},${version},${JSON.stringify(settings)}::text::jsonb)`,
    ),
  );
}
async function emptyMailAdapter(f: Fixture) {
  const { outcome, adapter_id } = await setAdapter(f, null, "email", 0, MAIL);
  if (adapter_id === null) throw new Error(outcome);
  return adapter_id;
}
async function mailAdapter(f: Fixture) {
  const adapter = await emptyMailAdapter(f);
  const key = await f.tenant((tx) => saveSecret(tx, adapter, "resend_api_key"));
  expect(key.outcome).toBe("ok");
  return adapter;
}
async function askMailLink(f: Fixture, adapter: string) {
  return f.tenant(async (tx) =>
    first(
      await tx<
        { outcome: string; binding_id: string | null }[]
      >`select outcome,binding_id from private.bind_adapter_email_in_tx(${adapter},'ada@example.org')`,
    ),
  );
}
async function linkMail(f: Fixture, adapter: string) {
  const { outcome, binding_id } = await askMailLink(f, adapter);
  if (binding_id === null) throw new Error(outcome);
  return binding_id;
}
async function makeCode(f: Fixture, adapter: string) {
  const code = hash();
  const { outcome } = await f.tenant(async (tx) =>
    first(
      await tx`select outcome from private.create_adapter_link_code_in_tx(${adapter},${code},300)`,
    ),
  );
  return { code, outcome };
}
async function useCode(f: Fixture, adapter: string, code: string) {
  const { outcome } = await f.runtime.begin(async (tx) =>
    first(
      await tx`select outcome from private.consume_adapter_link_code(${adapter},${code},987654321,987654322,${randomUUID()})`,
    ),
  );
  return outcome;
}
async function claimNotice(
  f: Fixture,
  { id, post }: Awaited<ReturnType<typeof delivery>>,
) {
  return f.worker(post.outbox, (tx) => claimDelivery(tx, id));
}
async function completeNotice(
  f: Fixture,
  { id, post }: Awaited<ReturnType<typeof delivery>>,
) {
  return f.worker(post.outbox, async (tx) => {
    await tx`select set_config('nech.adapter_delivery_id',${id},true)`;
    const { status } = first(
      await tx`select status from private.complete_adapter_delivery_in_tx(${id},1,'sent',null,200,null,clock_timestamp(),'42',123)`,
    );
    return status;
  });
}
async function endLink(f: Fixture, binding: string) {
  const { outcome } = await f.tenant(async (tx) =>
    first(
      await tx`select private.revoke_adapter_binding_in_tx(${binding}) outcome`,
    ),
  );
  expect(outcome).toBe("ok");
}
async function present(f: Fixture, adapter: string) {
  const rows = await f.admin<
    { purpose: string; id: string; provider_account: string | null }[]
  >`select c.purpose, c.id, to_jsonb(c)->>'provider_account' provider_account from private.adapter_credentials c where c.adapter_id=${adapter} and c.revoked_at is null order by c.purpose`;
  return rows.map(({ purpose, id, provider_account }) => ({
    purpose,
    id,
    account: provider_account,
  }));
}
async function linkState(f: Fixture, binding: string) {
  const { status } = first(
    await f.admin<
      { status: string }[]
    >`select status from public.adapter_bindings where id=${binding}`,
  );
  return status;
}
async function events(f: Fixture) {
  const rows = await f.admin<
    { event: string; actor: string | null; metadata: object }[]
  >`select event_type event, actor_participant_id actor, metadata from public.audit_events where workspace_id=${f.ws} and event_type like 'adapter%' order by event_type collate "C", metadata::text collate "C", actor_kind`;
  return rows.map((row) => ({ ...row }));
}
async function adapterRow(f: Fixture, adapter: string) {
  const row = first(
    await f.admin`select status,version,display_name,email_reply_domain,telegram_bot_username from public.adapters where id=${adapter}`,
  );
  return { ...row };
}
async function lockWorkspace(f: Fixture) {
  const { outcome } = await f.tenant(async (tx) =>
    first(
      await tx`select outcome from private.request_workspace_deletion_in_tx()`,
    ),
  );
  expect(outcome).toBe("scheduled");
}

test("[control:adapter-one-account] an Adapter with linked persons keeps its mail account", () =>
  fixture(async (f) => {
    const adapter = await mailAdapter(f);
    const save = (purpose: string) =>
      f.tenant((tx) => saveSecret(tx, adapter, purpose));
    expect((await save("resend_api_key")).outcome).toBe("ok");
    const key = await save("resend_api_key");
    expect(key.outcome).toBe("ok");
    const binding = await linkMail(f, adapter);
    const before = await present(f, adapter);
    expect((await save("resend_api_key")).outcome).toBe("conflict");
    expect(await present(f, adapter)).toEqual(before);
    expect(before.map(({ id }) => id)).toEqual([key.id]);
    for (const purpose of ["resend_webhook_secret", "reply_token_key"]) {
      expect((await save(purpose)).outcome).toBe("ok");
      expect((await save(purpose)).outcome).toBe("ok");
    }
    expect(await linkState(f, binding)).toBe("active");
    await endLink(f, binding);
    const next = await save("resend_api_key");
    expect(next.outcome).toBe("ok");
    expect((await present(f, adapter)).map(({ id }) => id)).toContain(next.id);
  }));

test("[control:adapter-link-mail-key] a person links an address only when the Adapter has a mail key", () =>
  fixture(async (f) => {
    const adapter = await emptyMailAdapter(f);
    const save = () =>
      f.tenant((tx) => saveSecret(tx, adapter, "resend_api_key"));
    expect(await askMailLink(f, adapter)).toEqual({
      outcome: "not_found",
      binding_id: null,
    });
    expect((await save()).outcome).toBe("ok");
    expect(await linkState(f, await linkMail(f, adapter))).toBe("active");
  }));

test("[control:adapter-first-mail-key] an Adapter with an earlier link and no key takes its first mail key", () =>
  fixture(async (f) => {
    const adapter = await emptyMailAdapter(f);
    const binding = randomUUID();
    await f.admin`insert into public.adapter_bindings(id,workspace_id,adapter_id,participant_id,kind,email_address,verified_at) values (${binding},${f.ws},${adapter},${f.owner},'email','ada@example.org',now())`;
    const saved = await f.tenant((tx) =>
      saveSecret(tx, adapter, "resend_api_key"),
    );
    expect(saved.outcome).toBe("ok");
    expect(await linkState(f, binding)).toBe("active");
  }));

test("[control:adapter-link-code-bot] a Link Code links a person only to the bot that it was made for", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    await endLink(f, binding);
    const save = async (account: string) =>
      (
        await f.tenant((tx) =>
          saveTelegramBot(tx, adapter, { account, username: "notify_bot" }),
        )
      ).outcome;
    const live = async () =>
      (
        await f.admin`select id from public.adapter_bindings where adapter_id=${adapter} and status='active'`
      ).length;
    expect((await makeCode(f, adapter)).outcome).toBe("not_found");
    expect(await save("111")).toBe("ok");
    const kept = await makeCode(f, adapter);
    const lost = await makeCode(f, adapter);
    expect([kept.outcome, lost.outcome]).toEqual(["ok", "ok"]);
    expect(await save("111")).toBe("ok");
    expect(await useCode(f, adapter, kept.code)).toBe("ok");
    const { id } = first(
      await f.admin<
        { id: string }[]
      >`select id from public.adapter_bindings where adapter_id=${adapter} and status='active'`,
    );
    await endLink(f, id);
    expect(await save("222")).toBe("ok");
    expect(await useCode(f, adapter, lost.code)).toBe("invalid");
    expect(await live()).toBe(0);
    const next = await makeCode(f, adapter);
    expect(await useCode(f, adapter, next.code)).toBe("ok");
    expect(await live()).toBe(1);
  }));

test("[control:adapter-one-bot] an Adapter that sent a notice keeps its bot, also with no linked person", () =>
  fixture(async (f) => {
    for (const state of ["waiting", "claimed", "sent"] as const) {
      const { adapter, binding } = await telegram(f);
      const save = async (account: string) =>
        (
          await f.tenant((tx) =>
            saveTelegramBot(tx, adapter, { account, username: "notify_bot" }),
          )
        ).outcome;
      expect(await save("111")).toBe("ok");
      const notice = await delivery(f, adapter, binding);
      if (state !== "waiting")
        expect((await claimNotice(f, notice)).outcome).toBe("claimed");
      if (state === "sent")
        expect(await completeNotice(f, notice)).toBe("sent");
      await endLink(f, binding);
      const before = await present(f, adapter);
      expect([state, await save("222")]).toEqual([
        state,
        state === "waiting" ? "ok" : "conflict",
      ]);
      if (state !== "waiting") {
        expect(await present(f, adapter)).toEqual(before);
        expect(await save("111")).toBe("ok");
      }
      await f.admin`update public.adapters set status='disabled',disabled_at=now() where id=${adapter}`;
    }
  }));

test("[control:adapter-bot-name-lengths] an Adapter takes each username that Telegram can give", () =>
  fixture(async (f) => {
    const { adapter } = await telegram(f);
    const save = async (username: string) =>
      (
        await f.tenant((tx) =>
          saveTelegramBot(tx, adapter, { account: "111", username }),
        )
      ).outcome;
    for (const username of ["nech", "a".repeat(32)]) {
      expect(await save(username)).toBe("ok");
      expect((await adapterRow(f, adapter)).telegram_bot_username).toBe(
        username,
      );
    }
    for (const username of ["abc", "a".repeat(33), "1bot"])
      expect(await save(username)).toBe("invalid_input");
  }));

test("[control:adapter-one-active] a conflict with the active Adapter of a kind names that Adapter", () =>
  fixture(async (f) => {
    const one = await mailAdapter(f);
    const refused = { outcome: "conflict", adapter_id: one, version: null };
    expect(await setAdapter(f, null, "email", 0, MAIL)).toEqual(refused);
    const { adapter_id: two } = await setAdapter(f, null, "email", 0, {
      ...MAIL,
      status: "disabled",
    });
    const on = { ...MAIL, status: "active" };
    expect(await setAdapter(f, two, "email", 1, on)).toEqual(refused);
    await setAdapter(f, one, "email", 1, { ...MAIL, status: "disabled" });
    expect((await setAdapter(f, two, "email", 1, on)).outcome).toBe("ok");
  }));

test("[control:adapter-made-token] only the function for a Telegram bot saves its tokens", () =>
  fixture(async (f) => {
    const { adapter } = await telegram(f);
    const save = (purpose: string) =>
      f.tenant((tx) => saveSecret(tx, adapter, purpose));
    for (const purpose of ["telegram_bot_token", "telegram_secret_token"])
      expect((await save(purpose)).outcome).toBe("invalid_input");
    expect(await present(f, adapter)).toEqual([]);
    expect((await save("reply_token_key")).outcome).toBe("ok");
  }));

test("[control:adapter-one-account-same-bot] a new token of the same bot keeps each link, and a different bot needs an Adapter with no linked persons", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    const save = (bot: Parameters<typeof saveTelegramBot>[2]) =>
      f.tenant((tx) => saveTelegramBot(tx, adapter, bot));
    const one = { account: "111", username: "notify_bot" };
    expect((await save(one)).outcome).toBe("ok");
    expect((await adapterRow(f, adapter)).version).toBe(1);
    const again = await save(one);
    expect(again.outcome).toBe("ok");
    const tokens = [
      {
        purpose: "telegram_bot_token",
        id: again.tokenId,
        account: "111",
      },
      {
        purpose: "telegram_secret_token",
        id: again.webhookId,
        account: "111",
      },
    ];
    expect(await present(f, adapter)).toEqual(tokens);
    expect(await linkState(f, binding)).toBe("active");

    const other = { account: "222", username: "second_bot" };
    const row = await adapterRow(f, adapter);
    const recorded = await events(f);
    expect((await save(other)).outcome).toBe("conflict");
    expect(await present(f, adapter)).toEqual(tokens);
    expect(await adapterRow(f, adapter)).toEqual(row);
    expect(await events(f)).toEqual(recorded);
    expect(await linkState(f, binding)).toBe("active");

    await endLink(f, binding);
    const moved = await save(other);
    expect(moved.outcome).toBe("ok");
    expect(await present(f, adapter)).toEqual([
      { purpose: "telegram_bot_token", id: moved.tokenId, account: "222" },
      { purpose: "telegram_secret_token", id: moved.webhookId, account: "222" },
    ]);
    expect(await adapterRow(f, adapter)).toMatchObject({
      version: 1,
      telegram_bot_username: "second_bot",
    });
  }));

test("[control:adapter-one-account-no-number] a token with no recorded number keeps each link only when the caller compared that token", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    const earlier = randomUUID();
    await f.admin`insert into private.adapter_credentials(id,workspace_id,adapter_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id) values (${earlier},${f.ws},${adapter},'telegram_bot_token',1,'test',${Buffer.alloc(12)},${Buffer.alloc(32)},${Buffer.alloc(16)},${f.owner})`;
    const bot = { account: "111", username: "notify_bot" };
    const save = (compared: { id: string | null; account: string | null }) =>
      f.tenant((tx) => saveTelegramBot(tx, adapter, { ...bot, compared }));
    for (const compared of [
      { id: randomUUID(), account: "111" },
      { id: null, account: null },
      { id: earlier, account: "222" },
      { id: earlier, account: null },
    ])
      expect((await save(compared)).outcome).toBe("conflict");
    expect((await present(f, adapter)).map(({ id }) => id)).toEqual([earlier]);
    expect((await save({ id: earlier, account: "111" })).outcome).toBe("ok");
    expect(await linkState(f, binding)).toBe("active");
    expect((await present(f, adapter)).map(({ account }) => account)).toEqual([
      "111",
      "111",
    ]);
  }));

test("[control:adapter-one-account-unreadable] a token that nobody can read gives way to a different bot when no person is linked", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    await endLink(f, binding);
    const earlier = randomUUID();
    await f.admin`insert into private.adapter_credentials(id,workspace_id,adapter_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id) values (${earlier},${f.ws},${adapter},'telegram_bot_token',1,'test',${Buffer.alloc(12)},${Buffer.alloc(32)},${Buffer.alloc(16)},${f.owner})`;
    const saved = await f.tenant((tx) =>
      saveTelegramBot(tx, adapter, {
        account: "111",
        username: "notify_bot",
        compared: { id: earlier, account: null },
      }),
    );
    expect(saved.outcome).toBe("ok");
  }));

test("[control:adapter-bot-function-callers] the function for a Telegram bot answers an owner or admin only, with a valid number and a Telegram Adapter", () =>
  fixture(async (f) => {
    const { adapter } = await telegram(f);
    const mail = await mailAdapter(f);
    const save = (id: string, account = "111") =>
      f.tenant((tx) =>
        saveTelegramBot(tx, id, { account, username: "notify_bot" }),
      );
    expect((await save(adapter, "11x")).outcome).toBe("invalid_input");
    expect((await save(mail)).outcome).toBe("invalid_input");
    expect((await save(randomUUID())).outcome).toBe("not_found");
    const read = async () =>
      f.tenant(async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.read_telegram_bot_in_tx(${adapter})`,
        ),
      );
    expect((await read()).outcome).toBe("ok");
    await f.admin`update public.participants set role='member' where id=${f.owner}`;
    expect((await save(adapter)).outcome).toBe("forbidden");
    expect((await read()).outcome).toBe("forbidden");
    expect(await present(f, adapter)).toEqual([]);
  }));

test("[control:adapter-one-account-domain] an Adapter with linked persons keeps its reply domain", () =>
  fixture(async (f) => {
    const adapter = await mailAdapter(f);
    const binding = await linkMail(f, adapter);
    const moved = { ...MAIL, emailReplyDomain: "example.net" };
    expect(await setAdapter(f, adapter, "email", 1, moved)).toEqual({
      outcome: "conflict",
      adapter_id: adapter,
      version: 1,
    });
    expect(
      await setAdapter(f, adapter, "email", 1, { ...moved, status: "active" }),
    ).toEqual({ outcome: "conflict", adapter_id: adapter, version: 1 });
    expect(await setAdapter(f, adapter, "email", 9, moved)).toEqual({
      outcome: "conflict",
      adapter_id: null,
      version: null,
    });
    expect(
      await setAdapter(f, adapter, "email", 1, {
        ...MAIL,
        displayName: "Post",
        emailFrom: "desk@example.org",
      }),
    ).toEqual({ outcome: "ok", adapter_id: adapter, version: 2 });
    expect(await linkState(f, binding)).toBe("active");
    await endLink(f, binding);
    expect((await setAdapter(f, adapter, "email", 2, moved)).outcome).toBe(
      "ok",
    );
    expect((await adapterRow(f, adapter)).email_reply_domain).toBe(
      "example.net",
    );
  }));

test("[control:adapter-disable] an admin turns an Adapter off in each case", () =>
  fixture(async (f) => {
    const adapter = await mailAdapter(f);
    const binding = await linkMail(f, adapter);
    const off = { ...MAIL, status: "disabled" };
    expect((await setAdapter(f, adapter, "email", 1, off)).outcome).toBe("ok");
    expect(await linkState(f, binding)).toBe("active");
    expect(
      (await setAdapter(f, adapter, "email", 2, { ...MAIL, status: "active" }))
        .outcome,
    ).toBe("ok");
    const { count } = first(
      await f.admin`select count(*)::int from public.messages where workspace_id=${f.ws}`,
    );
    expect(
      await setAdapter(f, adapter, "email", 3, {
        ...off,
        emailReplyDomain: "example.net",
      }),
    ).toEqual({ outcome: "ok", adapter_id: adapter, version: 4 });
    expect(await adapterRow(f, adapter)).toMatchObject({
      status: "disabled",
      email_reply_domain: "example.net",
    });
    expect(await linkState(f, binding)).toBe("revoked");
    expect(
      first(
        await f.admin`select count(*)::int from public.messages where workspace_id=${f.ws}`,
      ).count,
    ).toBe(count);
  }));

test("[control:adapter-disable-lock] under the Read-Only Lock a turn-off works and each other field stays", () =>
  fixture(async (f) => {
    const adapter = await mailAdapter(f);
    const binding = await linkMail(f, adapter);
    const before = await adapterRow(f, adapter);
    const edit = {
      displayName: "Post",
      emailFrom: "desk@example.org",
      emailReplyDomain: "example.net",
    };
    await lockWorkspace(f);
    await expect(
      setAdapter(f, adapter, "email", 1, { ...MAIL, displayName: "Post" }),
    ).rejects.toThrow("workspace_read_only");
    expect(
      await setAdapter(f, adapter, "email", 1, { ...edit, status: "disabled" }),
    ).toEqual({ outcome: "ok", adapter_id: adapter, version: 2 });
    expect(await adapterRow(f, adapter)).toEqual({
      ...before,
      status: "disabled",
      version: 2,
    });
    expect(await linkState(f, binding)).toBe("active");
    await endLink(f, binding);
  }));

test("[control:adapter-bot-name] an Adapter keeps the username that Telegram gave, and saves each other field", () =>
  fixture(async (f) => {
    const { adapter } = await telegram(f);
    const edit = (
      version: number,
      displayName: string,
      telegramBotUsername: string,
    ) =>
      setAdapter(f, adapter, "telegram", version, {
        displayName,
        telegramBotUsername,
      });
    expect((await edit(1, "Chat", "typed_bot")).outcome).toBe("ok");
    expect((await adapterRow(f, adapter)).telegram_bot_username).toBe(
      "typed_bot",
    );
    const saved = await f.tenant((tx) =>
      saveTelegramBot(tx, adapter, { account: "111", username: "real_bot" }),
    );
    expect(saved.outcome).toBe("ok");
    expect(await edit(2, "Notices", "typed_bot")).toEqual({
      outcome: "ok",
      adapter_id: adapter,
      version: 3,
    });
    expect(await adapterRow(f, adapter)).toMatchObject({
      display_name: "Notices",
      telegram_bot_username: "real_bot",
      version: 3,
    });
  }));

test("[control:adapter-audit] each change of an Adapter, a secret and a link writes one Audit Event with its person", () =>
  fixture(async (f) => {
    const adapter = await emptyMailAdapter(f);
    const actor = f.owner;
    const key = await f.tenant((tx) =>
      saveSecret(tx, adapter, "resend_api_key"),
    );
    const binding = await linkMail(f, adapter);
    expect(await setAdapter(f, adapter, "email", 1, MAIL)).toMatchObject({
      outcome: "ok",
      version: 2,
    });
    for (const [version, status] of [
      [2, "disabled"],
      [3, "active"],
    ] as const)
      await setAdapter(f, adapter, "email", version, {
        displayName: status,
        emailFrom: "desk@example.org",
        status,
      });
    await setAdapter(f, adapter, "email", 4, {
      displayName: "active",
      emailReplyDomain: "example.net",
      status: "disabled",
    });
    const link = { adapterId: adapter, kind: "email", participantId: f.owner };
    expect(await events(f)).toEqual([
      { event: "adapter.created", actor, metadata: { kind: "email" } },
      { event: "adapter.disabled", actor, metadata: { kind: "email" } },
      { event: "adapter.disabled", actor, metadata: { kind: "email" } },
      { event: "adapter.enabled", actor, metadata: { kind: "email" } },
      {
        event: "adapter.updated",
        actor,
        metadata: { kind: "email", fields: ["displayName", "emailFrom"] },
      },
      {
        event: "adapter.updated",
        actor,
        metadata: { kind: "email", fields: ["displayName"] },
      },
      {
        event: "adapter.updated",
        actor,
        metadata: { kind: "email", fields: ["emailReplyDomain"] },
      },
      { event: "adapter_binding.created", actor, metadata: link },
      { event: "adapter_binding.revoked", actor, metadata: link },
      {
        event: "adapter_credential.set",
        actor,
        metadata: { adapterId: adapter, purpose: "resend_api_key", version: 1 },
      },
    ]);
    const entities = await f.admin<
      { entity_type: string; entity_id: string }[]
    >`select distinct entity_type,entity_id from public.audit_events where workspace_id=${f.ws} and event_type like 'adapter%' order by entity_type`;
    expect(entities.map((row) => ({ ...row }))).toEqual([
      { entity_type: "adapter", entity_id: adapter },
      { entity_type: "adapter_binding", entity_id: binding },
      { entity_type: "adapter_credential", entity_id: key.id },
    ]);
  }));

test("[control:adapter-audit-actor] a link through a Link Code names the person of the code, and an operator change has no person", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    const saved = await f.tenant((tx) =>
      saveTelegramBot(tx, adapter, { account: "111", username: "notify_bot" }),
    );
    expect(saved.outcome).toBe("ok");
    const { code } = await makeCode(f, adapter);
    expect(await useCode(f, adapter, code)).toBe("ok");
    await f.admin`update public.adapters set display_name='Operator' where id=${adapter}`;
    await f.admin`update public.adapter_bindings set status='revoked',revoked_at=now() where adapter_id=${adapter} and status='active'`;
    const metadata = {
      adapterId: adapter,
      kind: "telegram",
      participantId: f.owner,
    };
    const kind = "telegram";
    expect(await events(f)).toEqual([
      { event: "adapter.created", actor: null, metadata: { kind } },
      {
        event: "adapter.updated",
        actor: null,
        metadata: { kind, fields: ["displayName"] },
      },
      { event: "adapter_binding.created", actor: f.owner, metadata },
      { event: "adapter_binding.created", actor: f.owner, metadata },
      { event: "adapter_binding.revoked", actor: f.owner, metadata },
      { event: "adapter_binding.revoked", actor: null, metadata },
      ...["telegram_bot_token", "telegram_secret_token"].map((purpose) => ({
        event: "adapter_credential.set",
        actor: f.owner,
        metadata: { adapterId: adapter, purpose, version: 1 },
      })),
    ]);
    expect(await linkState(f, binding)).toBe("revoked");
    const { text } = first(
      await f.admin<
        { text: string }[]
      >`select string_agg(a::text,'') as text from public.audit_events a where a.workspace_id=${f.ws}`,
    );
    for (const hidden of ["987654321", "987654322", "notify_bot"])
      expect(text).not.toContain(hidden);
  }));

test("[control:adapter-reseal] a new key ring version keeps the maker, the version, the account and each link", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    const keys = new Map([
      ["k1", randomBytes(32)],
      ["k2", randomBytes(32)],
    ]);
    const old = createSecretCipher({ activeKeyId: "k1", keys });
    const both = createSecretCipher({ activeKeyId: "k2", keys });
    const secretId = randomUUID();
    const plain = Buffer.from("111:" + "a".repeat(35));
    const sealed = must(
      old.sealAdapter(plain, {
        workspaceId: f.ws,
        adapterId: must(parseAdapterId(adapter)),
        purpose: "telegram_bot_token",
        secretId,
      }),
    );
    const saved = await f.tenant((tx) =>
      saveTelegramBot(tx, adapter, {
        account: "111",
        username: "notify_bot",
        token: { id: secretId, ...sealed },
      }),
    );
    expect(saved.outcome).toBe("ok");
    const row = async () => ({
      ...first(
        await f.admin`select key_id,version,provider_account,created_by_participant_id,revoked_at from private.adapter_credentials where id=${secretId}`,
      ),
    });
    const before = await row();
    const recorded = await events(f);
    expect(
      must(await resealAdapterCredential(f.db, f.human, both, { secretId })),
    ).toEqual({ secretId, keyId: "k2" });
    expect(await row()).toEqual({ ...before, key_id: "k2" });
    expect(await events(f)).toEqual(recorded);
    expect(await linkState(f, binding)).toBe("active");
  }));

test("[control:adapter-one-notice] two bots can give the same chat and message number, and a reply finds its own notice", () =>
  fixture(async (f) => {
    const one = await telegram(f);
    const sent = await delivery(f, one.adapter, one.binding);
    const complete = async (notice: typeof sent) => {
      expect((await claimNotice(f, notice)).outcome).toBe("claimed");
      return completeNotice(f, notice);
    };
    expect(await complete(sent)).toBe("sent");
    await f.admin`update public.adapters set status='disabled',disabled_at=now() where id=${one.adapter}`;
    const two = await telegram(f);
    const next = await delivery(f, two.adapter, two.binding);
    expect(await complete(next)).toBe("sent");
    const target = async (adapter: string) => {
      const rows = await f.runtime<
        { delivery_id: string }[]
      >`select delivery_id from private.lookup_adapter_reply_target(${adapter},null,123,'42')`;
      return rows.map(({ delivery_id }) => delivery_id);
    };
    expect(await target(two.adapter)).toEqual([next.id]);
    expect(await target(one.adapter)).toEqual([]);
  }));

test("[control:adapter-account-deletion] a Workspace with Adapters, secrets and links can be deleted", () =>
  fixture(async (f) => {
    const { adapter } = await telegram(f);
    await linkMail(f, await mailAdapter(f));
    const saved = await f.tenant((tx) =>
      saveTelegramBot(tx, adapter, { account: "111", username: "notify_bot" }),
    );
    expect(saved.outcome).toBe("ok");
    await lockWorkspace(f);
    await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
    const { outcome } = await f.worker("", async (tx) => {
      await tx`select outcome from private.mark_workspace_storage_purged_in_tx(${f.ws})`;
      return first(
        await tx`select outcome from private.finalize_workspace_deletion_in_tx(${f.ws})`,
      );
    });
    expect(outcome).toBe("finalized");
    expect(
      await f.admin`select id from public.adapters where workspace_id=${f.ws}`,
    ).toHaveLength(0);
  }));

test("[control:adapter-account-doors] each function that saves an Adapter secret, changes a reply domain or makes a link is in the known list", () =>
  fixture(async (f) => {
    const writers = async (pattern: string) => {
      const rows = await f.admin<{ name: string }[]>`
        select p.proname as name from pg_proc p
         where p.pronamespace in ('private'::regnamespace,'public'::regnamespace)
           and p.prokind in ('f','p')
           and lower(p.prosrc) ~ ${pattern}
         order by p.proname`;
      return rows.map(({ name }) => name);
    };
    expect({
      secrets: await writers("insert into private\\.adapter_credentials"),
      savesWith: await writers("private\\.save_adapter_secret\\("),
      domain: await writers("email_reply_domain\\s*="),
      asksForLinks: await writers("private\\.adapter_has_live_link\\("),
      username: await writers("telegram_bot_username\\s*="),
      links: await writers("insert into public\\.adapter_bindings"),
      codes: await writers("insert into private\\.adapter_link_codes"),
    }).toEqual({
      secrets: ["save_adapter_secret"],
      savesWith: ["set_adapter_credential_in_tx", "set_telegram_bot_in_tx"],
      domain: ["set_adapter_in_tx"],
      asksForLinks: [
        "set_adapter_credential_in_tx",
        "set_adapter_in_tx",
        "set_telegram_bot_in_tx",
      ],
      username: ["set_adapter_in_tx", "set_telegram_bot_in_tx"],
      links: ["bind_adapter_email_in_tx", "consume_adapter_link_code"],
      codes: ["create_adapter_link_code_in_tx"],
    });
  }));

test(
  "[control:adapter-typed-token-migration] the migration ends each webhook token that Nech did not make, one time",
  () =>
    withMigrationDatabase(async (db, _name, files, apply) => {
      for (const file of files.filter((name) => name < MIGRATION))
        await apply(file);
      const ws = randomUUID(),
        owner = randomUUID(),
        adapter = randomUUID();
      await db`insert into public.workspaces(id,slug,name) values (${ws},${"typed-" + ws.slice(0, 8)},'Typed')`;
      await db`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${owner},${ws},'human','owner',${randomUUID()},'Ada')`;
      await db`insert into public.adapters(id,workspace_id,kind,display_name,telegram_bot_username,created_by_participant_id,updated_by_participant_id) values (${adapter},${ws},'telegram','Chat','team_bot',${owner},${owner})`;
      for (const [version, purpose, ended] of [
        [1, "telegram_secret_token", true],
        [2, "telegram_secret_token", false],
        [1, "telegram_bot_token", false],
        [1, "reply_token_key", false],
      ] as const)
        await db`insert into private.adapter_credentials(workspace_id,adapter_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id,revoked_at) values (${ws},${adapter},${purpose},${version},'test',${Buffer.alloc(12)},${Buffer.alloc(32)},${Buffer.alloc(16)},${owner},${ended ? new Date() : null})`;
      const live = async () => {
        const rows = await db<
          { purpose: string }[]
        >`select purpose from private.adapter_credentials where revoked_at is null order by purpose`;
        return rows.map(({ purpose }) => purpose);
      };
      const recorded = async () => {
        const rows =
          await db`select event_type,actor_kind,entity_type,metadata from public.audit_events where workspace_id=${ws}`;
        return rows.map((row) => ({ ...row }));
      };
      const event = {
        event_type: "adapter_credential.revoked",
        actor_kind: "system_worker",
        entity_type: "adapter_credential",
        metadata: {
          adapterId: adapter,
          purpose: "telegram_secret_token",
          version: 2,
          reason: "nech_makes_this_token",
        },
      };
      await apply(MIGRATION);
      expect(await live()).toEqual(["reply_token_key", "telegram_bot_token"]);
      expect(await recorded()).toEqual([event]);
      const typed = (account: string | null) =>
        db`insert into private.adapter_credentials(workspace_id,adapter_id,purpose,version,key_id,iv,ciphertext,auth_tag,created_by_participant_id,provider_account) values (${ws},${adapter},'telegram_secret_token',3,'test',${Buffer.alloc(12)},${Buffer.alloc(32)},${Buffer.alloc(16)},${owner},${account})`;
      await expect(typed(null)).rejects.toThrow(
        "adapter_credentials_made_webhook_token_check",
      );
      await typed("111");
      const afterSave = await recorded();
      await apply(MIGRATION);
      expect(await live()).toEqual([
        "reply_token_key",
        "telegram_bot_token",
        "telegram_secret_token",
      ]);
      expect(await recorded()).toEqual(afterSave);
    }),
  60_000,
);
