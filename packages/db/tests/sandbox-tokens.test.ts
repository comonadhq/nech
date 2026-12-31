import { createPgCredentialLookupStore, createMemory } from "@nech/db";
import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  hashBearerToken,
  authenticateBearerToken,
  generateSandboxToken,
} from "@nech/auth";
import { fixture, must } from "./b17-schema-counts.test";
import {
  office,
  ask,
  answer,
  addFile,
  onlyWaiting,
  fateOf,
  say,
  idOf,
  key,
} from "./pending-messages-fixture";

test("[control:sandbox-isolation] SQL limits a machine to selected memberships even without a channel claim", () =>
  fixture(async (f) => {
    const o = await office(f),
      bot = await o.ai(o.alice);
    if (bot.principal.kind !== "machine") throw new Error("expected machine");
    const c = bot.principal.connectionId;
    const a = await o.chat(o.alice, bot),
      b = await o.chat(o.alice, bot);
    await f.admin`update public.conversations set kind='public_channel' where id=${b}`;
    await o.guest(b);
    const mint = (ids: string[], scopes: string[]) =>
      f.tenant(
        (tx) =>
          tx<
            { outcome: string; credential_id: string }[]
          >`select * from private.create_sandbox_token(${c},${ids}::uuid[],${scopes}::text[],3600,null,${hashBearerToken(randomUUID())})`,
      );
    expect((await mint([a], ["messages:read"]))[0]?.outcome).toBe("ok");
    expect((await mint([a], ["approvals:read"]))[0]?.outcome).toBe("forbidden");
    expect((await mint([f.conv], ["messages:read"]))[0]?.outcome).toBe(
      "forbidden",
    );
    const outsider = await o.person();
    const denied = await f.tenant(
      (tx) =>
        tx`select outcome from private.create_sandbox_token(${c},array[${a}::uuid],array['messages:read'],3600,null,${generateSandboxToken().tokenHash})`,
      outsider.principal,
    );
    expect(denied[0]?.outcome).toBe("forbidden");
    const [row] = await mint([a], ["messages:read", "messages:send"]);
    if (!row?.credential_id) throw new Error("missing token");
    const read = () =>
      f.tenant(async (tx) => {
        await tx`select set_config('nech.principal_kind','machine',true),set_config('nech.credential_id',${row.credential_id},true),set_config('nech.participant_id',${bot.id},true),set_config('nech.connection_id',${c},true)`;
        expect(
          (
            await tx`select outcome from private.list_sandbox_tokens(null,false)`
          )[0]?.outcome,
        ).toBe("forbidden");
        expect(
          (
            await tx`select outcome from private.schedule_message_in_tx(${a},'x',null,null,null,false,'{}',null,now())`
          )[0]?.outcome,
        ).toBe("forbidden");
        expect(
          (
            await tx`select private.is_conversation_member(${f.ws},${b}) as member`
          )[0]?.member,
        ).toBe(false);
        expect(
          await tx`select id from public.contacts where conversation_id=${b}`,
        ).toHaveLength(0);
        return (await tx`select conversation_id from public.channels`).map(
          (x) => x.conversation_id,
        );
      });
    expect(await read()).toEqual([a]);
    await f.admin`update public.conversation_members set revoked_at=now() where participant_id=${bot.id} and conversation_id=${a}`;
    expect(await read()).toEqual([]);
  }));

test("[control:sandbox-held] a sandbox reply to a guest waits and workspace memories stay private", () =>
  fixture(async (f) => {
    const { alice, ai, chat, guest } = await office(f);
    const bot = await ai(alice);
    if (bot.principal.kind !== "machine") throw Error("expected machine");
    const c = bot.principal.connectionId;
    const room = await chat(alice, bot);
    const visitor = await guest(room);
    const root = await idOf(say(f, visitor, room));
    const raw = generateSandboxToken();
    const [created] = await f.tenant(
      (tx) =>
        tx`select * from private.create_sandbox_token(${c},array[${room}::uuid],array['messages:send','messages:read','memory:read','memory:write'],3600,null,${raw.tokenHash})`,
    );
    expect(created?.outcome).toBe("ok");
    const principal = must(
      await authenticateBearerToken(
        createPgCredentialLookupStore(f.db),
        raw.rawToken,
        f.ws,
      ),
    );
    const sandbox = { ...bot, principal };
    expect(await fateOf(say(f, sandbox, room, { thread: root }))).toBe("waits");
    expect((await onlyWaiting(f, alice)).id).toBeDefined();
    const memory = {
      scope: "workspace",
      conversationId: null,
      kind: "decision",
      requestedStatus: "active",
      content: {
        title: "Private budget",
        summary: null,
        body: "Closed",
        tags: [],
        knowledgeDomains: [],
      },
      sources: [],
      replacesMemoryId: null,
      idempotencyKey: key(),
    } as const;
    const saved = must(await createMemory(f.db, f.human, memory));
    expect(
      await createMemory(f.db, principal, { ...memory, idempotencyKey: key() }),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
    await f.tenant(async (tx) => {
      await tx`select set_config('nech.principal_kind','machine',true),set_config('nech.credential_id',${created?.credential_id},true),set_config('nech.participant_id',${bot.id},true),set_config('nech.connection_id',${c},true)`;
      expect(
        await tx`select id from public.memory_records where id=${saved.record.id}`,
      ).toHaveLength(0);
      expect(
        await tx`select memory_id from public.memory_versions where memory_id=${saved.record.id}`,
      ).toHaveLength(0);
      for (const channel of [room, null, f.conv]) {
        const [sub] =
          await tx`select outcome from private.prepare_mcp_event_subscription_in_tx_v2('test',${"connection:" + c},'message.created',${channel},array['messages:read'],null,false)`;
        expect(sub?.outcome).toBe(channel === room ? "ok" : "forbidden");
      }
    });
  }));

test("[control:sandbox-cap] only one concurrent issue takes the final place", () =>
  fixture(async (f) => {
    const { ai, alice, chat } = await office(f),
      bot = await ai(alice);
    if (bot.principal.kind !== "machine") throw Error("expected machine");
    const c = bot.principal.connectionId,
      room = await chat(alice, bot);
    await f.admin`insert into private.credentials(workspace_id,participant_id,connection_id,principal_kind,token_prefix,token_hash,allowed_conversation_ids,scopes,expires_at)
 select ${f.ws},${bot.id},${c},'machine','nech_sbx_',replace(gen_random_uuid()::text,'-','')||repeat('a',32),array[${room}::uuid],array['messages:read'],now()+interval '1 hour' from generate_series(1,19)`;
    const issue = () =>
      f.tenant(
        async (tx) =>
          (
            await tx`select outcome from private.create_sandbox_token(${c},array[${room}::uuid],array['messages:read'],3600,null,${generateSandboxToken().tokenHash})`
          )[0]?.outcome,
      );
    expect((await Promise.all([issue(), issue()])).sort()).toEqual([
      "conflict",
      "ok",
    ]);
  }));

test("[control:sandbox-workspace] a service needs an administrator and shares the workspace limit", () =>
  fixture(async (f) => {
    const o = await office(f);
    const service = await o.ai(o.alice);
    await f.admin`update public.participants set kind='service',owner_participant_id=null where id=${service.id}`;
    const room = await o.chat(o.alice, service);
    if (service.principal.kind !== "machine") throw Error("expected machine");
    const c = service.principal.connectionId;
    const issue = (who: typeof o.alice) =>
      f.tenant(
        async (tx) =>
          (
            await tx`select outcome from private.create_sandbox_token(${c},array[${room}::uuid],array['messages:read'],3600,null,${generateSandboxToken().tokenHash})`
          )[0]?.outcome,
        who.principal,
      );
    expect(await issue(await o.person())).toBe("forbidden");
    expect(await issue(o.alice)).toBe("ok");
    for (const count of [20, 20, 9]) {
      const bot = await o.ai(o.alice);
      const channel = await o.chat(o.alice, bot);
      if (bot.principal.kind !== "machine") throw Error("expected machine");
      await f.admin`insert into private.credentials(workspace_id,participant_id,connection_id,principal_kind,token_prefix,token_hash,allowed_conversation_ids,scopes,expires_at)
      select ${f.ws},${bot.id},${bot.principal.connectionId},'machine','nech_sbx_',replace(gen_random_uuid()::text,'-','')||repeat('a',32),array[${channel}::uuid],array['messages:read'],now()+interval '1 hour' from generate_series(1,${count}::int)`;
    }
    expect(await issue(o.alice)).toBe("conflict");
  }));

test("[control:sandbox-data] requests, answers, files and memories stay in their selected channel", () =>
  fixture(async (f) => {
    const o = await office(f);
    const bot = await o.ai(o.alice);
    if (bot.principal.kind !== "machine") throw Error("expected machine");
    const selected = await o.chat(o.alice, bot),
      hidden = await o.chat(o.alice, bot);
    const connection = bot.principal.connectionId;
    await f.admin`update public.conversations set kind='public_channel' where id=${hidden}`;
    for (const room of [selected, hidden]) {
      const root = await f.post(null, room);
      const [request] = await f.tenant(
        (tx) =>
          tx`select outcome from private.create_request_in_tx(${room},${bot.id},'Review','Read','{}',false,3600,${root.id},null,${randomUUID()})`,
      );
      expect(request?.outcome).toBe("ok");
      const question = await ask(f, o.alice, bot, room);
      await answer(f, bot, question.id, "Friday");
      await addFile(f, o.alice, room);
      must(
        await createMemory(f.db, f.human, {
          scope: "conversation",
          conversationId: room,
          kind: "decision",
          requestedStatus: "active",
          content: {
            title: "Invoice",
            summary: null,
            body: "Pay",
            tags: [],
            knowledgeDomains: [],
          },
          sources: [],
          replacesMemoryId: null,
          idempotencyKey: key(),
        }),
      );
    }
    const [created] = await f.tenant(
      (tx) =>
        tx`select * from private.create_sandbox_token(${connection},array[${selected}::uuid],array['messages:read','requests:read','requests:write','knowledge:read','knowledge:write','artefacts:read','memory:read','memory:write'],3600,null,${generateSandboxToken().tokenHash})`,
    );
    expect(created?.outcome).toBe("ok");
    await f.tenant(async (tx) => {
      await tx`select set_config('nech.principal_kind','machine',true),set_config('nech.credential_id',${created?.credential_id},true),set_config('nech.participant_id',${bot.id},true),set_config('nech.connection_id',${connection},true)`;
      for (const table of [
        "messages",
        "requests",
        "request_transitions",
        "knowledge_requests",
        "knowledge_responses",
        "artefacts",
        "artefact_versions",
        "memory_records",
      ]) {
        const rows =
          await tx`select distinct conversation_id from public.${tx(table)}`;
        expect(
          rows.map((r) => r.conversation_id),
          table,
        ).toEqual([selected]);
      }
      const [attempt] =
        await tx`select outcome from private.create_request_in_tx(${hidden},${o.alice.id},'Review','Read','{}',false,3600,null,null,${randomUUID()})`;
      expect(attempt?.outcome).not.toBe("ok");
    });
  }));
