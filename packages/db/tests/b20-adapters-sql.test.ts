import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import type postgres from "postgres";
import { publicSchema } from "../src/schema/workspaces";
import { SUPABASE_WORKDIR } from "./test-env";
import { first, fixture, type Fixture } from "./b17-schema-counts.test";

test("[control:b20-migration-copy] migration matches the declarative schema byte for byte", () => {
  const root = join(SUPABASE_WORKDIR, "supabase");
  expect(
    readdirSync(join(root, "migrations")).filter((name) =>
      name.endsWith(".sql"),
    ),
  ).toHaveLength(36);
  expect(readFileSync(join(root, "schemas/97_adapters.sql"))).toEqual(
    readFileSync(join(root, "migrations/20261218000100_b20_adapters.sql")),
  );
});

test("[control:b20-schema-counts] adapter tables force RLS and the worker payload preserves transport and payload fields", () =>
  fixture(async ({ admin }) => {
    expect(Object.keys(publicSchema)).toHaveLength(44);
    expect(
      first(
        await admin`select
(select count(*)::int from pg_class where relkind='r' and relnamespace in ('public'::regnamespace,'private'::regnamespace) and relrowsecurity and relforcerowsecurity) as tables,
(select count(*)::int from pg_roles where starts_with(rolname,'nech_') and not rolsuper and not rolbypassrls and not rolinherit) as roles,
(select count(distinct proowner)::int from pg_proc where pronamespace='private'::regnamespace and prosecdef) as owners,
(select count(*)::int from supabase_migrations.schema_migrations) as migrations`,
      ),
    ).toEqual({ tables: 71, roles: 25, owners: 21, migrations: 36 });
    expect(
      first(
        await admin`select proargnames[3:] as columns from pg_proc where oid='private.load_delivery_payload_in_tx(uuid,bigint)'::regprocedure`,
      ).columns,
    ).toEqual([
      "delivery_id",
      "connection_id",
      "recipient_participant_id",
      "destination_url",
      "target_active",
      "conversation_id",
      "conversation_kind",
      "channel_slug",
      "channel_name",
      "message_json",
      "reply_count",
      "latest_reply_at",
      "mentions_json",
      "envelopes_json",
      "payload_mode",
      "pointer_json",
      "transport",
      "provider",
    ]);
  }));

export async function telegram(f: Fixture) {
  const adapter = randomUUID(),
    binding = randomUUID();
  await f.admin`insert into public.adapters(id,workspace_id,kind,display_name,telegram_bot_username,created_by_participant_id,updated_by_participant_id)
values(${adapter},${f.ws},'telegram','Notifications','notify_bot',${f.owner},${f.owner})`;
  await f.admin`insert into public.adapter_bindings(id,workspace_id,adapter_id,participant_id,kind,telegram_user_id,telegram_chat_id,verified_at)
values(${binding},${f.ws},${adapter},${f.owner},'telegram',123,123,now())`;
  return { adapter, binding };
}
export async function delivery(f: Fixture, adapter: string, binding: string) {
  const { principal } = await f.joinContact();
  const post = await f.post((await f.post()).id, f.conv, [], principal);
  const id = randomUUID();
  await f.admin`insert into public.adapter_deliveries(id,workspace_id,adapter_id,binding_id,participant_id,conversation_id,message_id,outbox_id,purpose,next_attempt_at,expires_at)
values(${id},${f.ws},${adapter},${binding},${f.owner},${f.conv},${post.id},${post.outbox},'message',now(),now()+interval '1 hour')`;
  return { post, id, author: principal };
}
export async function claimDelivery(tx: postgres.TransactionSql, id: string) {
  await tx`select set_config('nech.adapter_delivery_id',${id},true)`;
  return first(
    await tx`select outcome,dead_letter_reason,message_text from private.claim_adapter_delivery_in_tx(${id})`,
  );
}

test("a deleted message dead letters without text and adapter deletion removes the attempt", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    const { id, post, author } = await delivery(f, adapter, binding);
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.delete_message_in_tx(${f.conv},${post.id})`,
          ).outcome,
        author,
      ),
    ).toBe("ok");
    expect(await f.worker(post.outbox, (tx) => claimDelivery(tx, id))).toEqual({
      outcome: "dead_lettered",
      dead_letter_reason: "MESSAGE_DELETED",
      message_text: null,
    });
    const attempts = () =>
      f.admin`select failure_code from private.adapter_delivery_attempts where adapter_delivery_id=${id}`;
    expect([...(await attempts())]).toEqual([
      { failure_code: "MESSAGE_DELETED" },
    ]);
    await f.admin`delete from public.adapters where id=${adapter}`;
    expect(await attempts()).toHaveLength(0);
    expect(
      await f.admin`select id from public.adapter_deliveries where id=${id}`,
    ).toHaveLength(0);
  }));

test("only the current lease can record a provider receipt and a binding delete cascades", () =>
  fixture(async (f) => {
    const { adapter, binding } = await telegram(f);
    const { id, post } = await delivery(f, adapter, binding);
    await f.worker(post.outbox, async (tx) => {
      expect(await claimDelivery(tx, id)).toEqual({
        outcome: "claimed",
        dead_letter_reason: null,
        message_text: "history fixture",
      });
      const complete = async (token: number) =>
        first(
          await tx`select outcome,status from private.complete_adapter_delivery_in_tx(${id},${token},'sent',null,200,null,clock_timestamp(),'42',123)`,
        );
      const stale = { outcome: "stale_lease", status: null };
      expect(await complete(2)).toEqual(stale);
      expect(await complete(1)).toEqual({
        outcome: "completed",
        status: "sent",
      });
      expect(await complete(1)).toEqual(stale);
    });
    expect(
      first(
        await f.admin`select provider_message_id,provider_chat_id::text from public.adapter_deliveries where id=${id}`,
      ),
    ).toEqual({ provider_message_id: "42", provider_chat_id: "123" });
    await f.admin`delete from public.adapter_bindings where id=${binding}`;
    expect(
      await f.admin`select id from public.adapter_deliveries where id=${id}`,
    ).toHaveLength(0);
    expect(
      await f.admin`select id from public.adapters where id=${adapter}`,
    ).toHaveLength(1);
  }));
