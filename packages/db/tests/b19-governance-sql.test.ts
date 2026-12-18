import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseMessageId, type ParticipantPrincipal } from "@nech/auth";
import {
  deleteMessage,
  listConversationMessages,
  setContactWebhookInTx,
} from "@nech/db";
import type postgres from "postgres";
import { SUPABASE_WORKDIR } from "./test-env";
import {
  claim,
  first,
  fixture,
  hash,
  hook,
  must,
  payload,
  type Fixture,
} from "./b17-schema-counts.test";

const parameterHash =
  "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

async function createRequest(
  f: Fixture,
  actor: ParticipantPrincipal,
  cause: string | null = null,
  key: string = randomUUID(),
) {
  return f.tenant(
    async (tx) =>
      first(
        await tx<
          {
            outcome: string;
            request_id: string | null;
            message_id: string | null;
            outbox_id: string | null;
          }[]
        >`select outcome,request_id,message_id,outbox_id
    from private.create_request_in_tx(${f.conv},${f.owner},'Review','Review this change','{}',false,3600,null,${cause},${key})`,
      ),
    actor,
  );
}

async function requestApproval(
  tx: postgres.TransactionSql,
  f: Fixture,
  key: string,
  request: string | null = null,
  ttl: number | null = null,
) {
  return first(
    await tx<
      {
        outcome: string;
        approval_id: string;
        message_id: string;
        outbox_id: string;
        replayed: boolean;
      }[]
    >`select outcome,approval_id,message_id,outbox_id,replayed from private.request_approval_in_tx(
    ${f.conv},${f.owner},'publish','{}',${parameterHash},'Review this change','Publish the change',${key},null,null,${request},null,${ttl})`,
  );
}

async function decide(
  tx: postgres.TransactionSql,
  id: string,
  key: string = randomUUID(),
) {
  return first(
    await tx`select outcome, reason, status, replayed from private.decide_approval_in_tx(${id},'approve',null,${key})`,
  );
}

test("[control:b19-schema-counts] tenant tables, writer roles, migrations and the two append signatures converge", () =>
  fixture(async (f) => {
    expect(
      first(
        await f.admin`select count(*) filter(where relnamespace='public'::regnamespace)::int exposed,
    count(*) filter(where relnamespace='private'::regnamespace)::int internal,
    (select count(distinct proowner)::int from pg_proc where pronamespace='private'::regnamespace and prosecdef) owners,
    (select count(*)::int from pg_roles where rolname like 'nech\\_%' and not rolsuper and not rolbypassrls and not rolinherit) roles,
    (select count(*)::int from supabase_migrations.schema_migrations) migrations
    from pg_class where relkind='r' and relrowsecurity and relforcerowsecurity`,
      ),
    ).toEqual({
      exposed: 44,
      internal: 27,
      owners: 21,
      roles: 25,
      migrations: 21,
    });
    expect(
      Array.from(
        await f.admin`select proname,pronargs::int args,pronargdefaults::int defaults from pg_proc where pronamespace='private'::regnamespace
    and proname in ('append_message_core_with_refs_in_tx','append_message_in_tx') order by proname,pronargs`,
      ),
    ).toEqual([
      { proname: "append_message_core_with_refs_in_tx", args: 18, defaults: 4 },
      { proname: "append_message_in_tx", args: 11, defaults: 1 },
      { proname: "append_message_in_tx", args: 13, defaults: 0 },
    ]);
  }));

test("[control:b19-migration-copy] the migration bytes match the governance schema", () => {
  const root = join(SUPABASE_WORKDIR, "supabase");
  expect(
    readFileSync(
      join(root, "migrations/20261217000100_b19_governance_and_approvals.sql"),
    ),
  ).toEqual(
    readFileSync(join(root, "schemas/96_governance_and_approvals.sql")),
  );
});

export async function expand(f: Fixture, outbox: string) {
  return f.worker(outbox, async (tx) =>
    first(
      await tx`select outcome,target_count from private.expand_outbox_in_tx(${outbox})`,
    ),
  );
}

async function channelPolicy(
  f: Fixture,
  version: number,
  wakeMode: string,
  paused = false,
) {
  expect(
    await f.tenant(async (tx) =>
      first(
        await tx`select outcome,version from private.set_policy_in_tx(
    'channel',${f.conv},null,null,${version},jsonb_build_object('wakeMode',${wakeMode}::text,'paused',${paused}::boolean))`,
      ),
    ),
  ).toEqual({ outcome: "ok", version: version + 1 });
}

async function append(
  f: Fixture,
  actor: ParticipantPrincipal,
  cause: string | null,
  correlation: string | null,
  mention: string | null = null,
) {
  return f.tenant(
    async (tx) =>
      first(
        await tx<
          { outcome: string; message_id: string; outbox_id: string }[]
        >`select outcome,message_id,outbox_id from private.append_message_in_tx(
    ${f.conv},${randomUUID()},${hash()},'[{"type":"text","text":"Message"}]',null,false,${mention === null ? null : [mention]}::uuid[],null,null,null,null,${cause},${correlation})`,
      ),
    actor,
  );
}

test("[control:b19-wake-mode-sql] default targeting, manual, coalescing and both releases preserve only eligible wakes", () =>
  fixture(async (f) => {
    const recipient = await f.joinContact();
    const h = hook();
    must(
      await f.run((tx) => setContactWebhookInTx(tx, h), recipient.principal),
    );
    const ordinary = await f.post();
    expect(await expand(f, ordinary.outbox)).toEqual({
      outcome: "expanded",
      target_count: 0,
    });
    const targeted = await append(
      f,
      f.human,
      null,
      null,
      recipient.participantId,
    );
    expect(await expand(f, targeted.outbox_id)).toEqual({
      outcome: "expanded",
      target_count: 1,
    });
    const own = await f.post(null, f.conv, [], recipient.principal);
    expect(await expand(f, own.outbox)).toEqual({
      outcome: "expanded",
      target_count: 0,
    });
    expect(await expand(f, (await f.post(own.id)).outbox)).toEqual({
      outcome: "expanded",
      target_count: 1,
    });
    await channelPolicy(f, 0, "all_messages", true);
    const earlier = await f.post();
    const latest = await f.post();
    for (const msg of [latest, earlier]) {
      expect(await expand(f, msg.outbox)).toEqual({
        outcome: "expanded",
        target_count: 0,
      });
    }
    const held = first(
      await f.admin<
        { id: string; latest_message_id: string; held_count: number }[]
      >`select id,latest_message_id,held_count
    from private.held_wakes where workspace_id=${f.ws}`,
    );
    expect(held).toMatchObject({ latest_message_id: latest.id, held_count: 2 });
    expect(
      first(
        await f.workerDb`select * from private.lookup_held_wake_for_worker(${f.ws},${held.id})`,
      ),
    ).toEqual({ workspace_id: f.ws, held_wake_id: held.id });
    const cursor = first(
      await f.admin<
        { at: string }[]
      >`select (first_held_at-interval '1 microsecond')::text as at from private.held_wakes where id=${held.id}`,
    ).at;
    const due = async () =>
      Array.from(
        await f.workerDb`select workspace_id,held_wake_id from private.list_due_held_wakes_for_worker(
      ${cursor},
      '00000000-0000-0000-0000-000000000000',500) where held_wake_id=${held.id}`,
      );
    expect(await due()).toEqual([]);
    const release = () =>
      f.worker("", async (tx) => {
        await tx`select set_config('nech.held_wake_id',${held.id},true)`;
        return first(
          await tx`select * from private.release_held_wake_in_tx(${held.id})`,
        );
      });
    for (const [version, mode] of [
      [1, "manual"],
      [2, "mentions_and_requests"],
    ] as const) {
      await channelPolicy(f, version, mode);
      expect(await due()).toEqual([
        { workspace_id: f.ws, held_wake_id: held.id },
      ]);
      expect(await release()).toEqual({ outcome: "held", outbox_id: null });
      expect(await due()).toEqual([]);
      expect(
        await f.tenant(async (tx) =>
          first(
            await tx`select * from private.release_held_wake_admin_in_tx(${h.connectionId},${f.conv})`,
          ),
        ),
      ).toEqual({ outcome: "held", outbox_id: null });
    }
    await channelPolicy(f, 3, "all_messages");
    expect(await due()).toEqual([
      { workspace_id: f.ws, held_wake_id: held.id },
    ]);
    const released = await release();
    expect(released.outcome).toBe("released");
    const lease = await claim(f, released.outbox_id);
    expect(lease.count).toBe(1);
    expect(await payload(f, released.outbox_id, lease)).toMatchObject({
      payload_mode: "pointer",
      message_json: null,
      pointer_json: { messageId: latest.id },
    });
    expect(await release()).toEqual({ outcome: "missing", outbox_id: null });
    expect(await due()).toEqual([]);
  }));

test("[control:b19-delivery-compat] 11 arguments still charge the burst bucket and a failed send rolls back all writes", () =>
  fixture(async (f) => {
    const c = await f.joinContact();
    const key = randomUUID();
    await f.tenant(async (tx) => {
      for (let count = 0; count < 30; count++) {
        const posted = first(
          await tx`select outcome,replayed from private.append_message_in_tx(${f.conv},${count === 0 ? key : randomUUID()},${key},
        '[{"type":"text","text":"Burst"}]',null,false,null,null,null,null,null)`,
        );
        expect(posted).toEqual({ outcome: "ok", replayed: false });
      }
      expect(
        first(
          await tx`select outcome,replayed from private.append_message_in_tx(${f.conv},${key},${key},
      '[{"type":"text","text":"Burst"}]',null,false,null,null,null,null,null)`,
        ),
      ).toEqual({ outcome: "ok", replayed: true });
    }, c.principal);
    await expect(f.post(null, f.conv, [], c.principal)).rejects.toMatchObject({
      code: "NB409",
      message: "policy_budget_exceeded:burst:31:30",
    });
    expect(
      first(
        await f.admin`select last_sequence::int seq,
    (select count(*)::int from private.workflow_budgets where workspace_id=${f.ws}) budgets,
    (select count(*)::int from public.outbox_events where workspace_id=${f.ws}) events
    from public.conversations where id=${f.conv}`,
      ),
    ).toEqual({ seq: 30, budgets: 30, events: 30 });
  }));

test("readers accept both approval kinds and hide frozen correlation data on deleted messages", () =>
  fixture(async (f) => {
    const c = await f.joinContact();
    const requested = await f.tenant(
      (tx) => requestApproval(tx, f, randomUUID()),
      c.principal,
    );
    expect(
      await f.tenant((tx) => decide(tx, requested.approval_id)),
    ).toMatchObject({ status: "approved" });
    const source = await f.post();
    const reply = await append(f, f.human, source.id, source.id);
    const messageId = must(parseMessageId(reply.message_id));
    const read = async () =>
      must(
        await listConversationMessages(f.db, f.human, {
          conversationId: f.conv,
          limit: 20,
        }),
      ).messages;
    const before = await read();
    expect(before.map((x) => x.kind).sort()).toEqual([
      "approval_request",
      "approval_response",
      "message",
      "message",
    ]);
    expect(before.find((x) => x.id === messageId)).toMatchObject({
      causationId: source.id,
      correlationId: source.id,
    });
    must(
      await deleteMessage(f.db, f.human, { conversationId: f.conv, messageId }),
    );
    expect(
      first(
        await f.admin`select correlation_id,causation_id from public.messages where id=${messageId}`,
      ),
    ).toEqual({ correlation_id: source.id, causation_id: source.id });
    expect((await read()).find((x) => x.id === messageId)).toMatchObject({
      status: "deleted",
      causationId: null,
      correlationId: null,
    });
  }));

test("a policy reference protects a request while a conversation cascades and workspace audit retention wins", () =>
  fixture(async (f) => {
    const assignee = randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values (${assignee},${f.ws},'agent','member','Reviewer')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${f.conv},${assignee},'member')`;
    const r = await f.tenant(async (tx) =>
      first(
        await tx<
          { outcome: string; request_id: string; message_id: string }[]
        >`select outcome,request_id,message_id from private.create_request_in_tx(${f.conv},${assignee},'Review','Check','{}',false,3600,null,null,${randomUUID()})`,
      ),
    );
    expect(r.outcome).toBe("ok");
    const reply = await append(f, f.human, r.message_id, null);
    expect(
      first(
        await f.admin`select policy_request_id,request_id from public.messages where id=${reply.message_id}`,
      ),
    ).toEqual({ policy_request_id: r.request_id, request_id: null });
    await expect(
      f.admin`delete from public.requests where id=${r.request_id}`,
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "messages_policy_request_fkey",
    });
    expect(
      first(
        await f.admin`delete from public.conversations where id=${f.conv} returning id`,
      ),
    ).toEqual({ id: f.conv });
    expect(
      first(
        await f.admin`select (select count(*)::int from public.requests where id=${r.request_id}) requests,
    (select count(*)::int from public.messages where id=${reply.message_id}) replies`,
      ),
    ).toEqual({ requests: 0, replies: 0 });
    await expect(
      f.admin`delete from public.workspaces where id=${f.ws}`,
    ).rejects.toMatchObject({
      code: "23503",
      constraint_name: "audit_events_workspace_id_fkey",
    });
  }));

test("approval anchors and both scope lists gate inbox, delivery, release, causes and correlations", () =>
  fixture(async (f) => {
    const sender = await f.joinContact();
    const visible = await f.joinContact();
    const grant = await f.joinContact();
    const bearer = await f.joinContact();
    const r = await createRequest(f, sender.principal);
    const hidden = await f.joinContact();
    const recipients = [visible, grant, bearer, hidden];
    for (const c of recipients) {
      must(await f.run((tx) => setContactWebhookInTx(tx, hook()), c.principal));
    }
    await f.admin`update public.contacts set scopes=array_remove(scopes,'requests:read') where id=${grant.id}`;
    await f.admin`update private.credentials set scopes=array_remove(scopes,'requests:read') where id=${bearer.principal.credentialId}`;
    const ask = () =>
      f.tenant(
        (tx) => requestApproval(tx, f, randomUUID(), r.request_id),
        sender.principal,
      );
    const a = await ask();
    expect(a.outcome).toBe("ok");
    const inbox = await f.admin<
      { recipient_participant_id: string }[]
    >`select recipient_participant_id from public.inbox_items where message_id=${a.message_id}`;
    expect(inbox.map((x) => x.recipient_participant_id).sort()).toEqual(
      [f.owner, visible.participantId, bearer.participantId].sort(),
    );
    for (const c of recipients) {
      const result = await f.tenant(
        async (tx) =>
          first(
            await tx`select
      (select count(*)::int from public.approvals where id=${a.approval_id}) approvals,
      (select count(*)::int from public.messages where id=${a.message_id}) messages,
      (select count(*)::int from public.inbox_items where message_id=${a.message_id}) inbox`,
          ),
        c.principal,
      );
      expect(result).toEqual(
        c === visible
          ? { approvals: 1, messages: 1, inbox: 1 }
          : { approvals: 0, messages: 0, inbox: 0 },
      );
    }
    await channelPolicy(f, 0, "all_messages");
    expect(await expand(f, a.outbox_id)).toEqual({
      outcome: "expanded",
      target_count: 1,
    });
    expect(
      first(
        await f.admin`select recipient_participant_id from public.deliveries where outbox_id=${a.outbox_id}`,
      ).recipient_participant_id,
    ).toBe(visible.participantId);
    await channelPolicy(f, 1, "all_messages", true);
    const pending = await ask();
    expect(await expand(f, pending.outbox_id)).toEqual({
      outcome: "expanded",
      target_count: 0,
    });
    const held = await f.admin<
      { id: string }[]
    >`select id from private.held_wakes where workspace_id=${f.ws}`;
    expect(held).toHaveLength(1);
    await f.admin`update private.credentials set scopes=array_remove(scopes,'approvals:read') where id=${visible.principal.credentialId}`;
    expect(
      await f.worker("", async (tx) => {
        const id = first(held).id;
        await tx`select set_config('nech.held_wake_id',${id},true)`;
        return first(
          await tx`select * from private.release_held_wake_in_tx(${id})`,
        );
      }),
    ).toEqual({ outcome: "dropped", outbox_id: null });
    async function references(message: string, key: string) {
      const actor = bearer.principal;
      return [
        (await append(f, actor, message, null)).outcome,
        (await append(f, actor, null, key)).outcome,
        (await createRequest(f, actor, message)).outcome,
      ];
    }
    for (const scope of ["requests:read", "messages:read"]) {
      await f.admin`update private.credentials set scopes=array_remove(private.contact_scopes(),${scope}) where id=${bearer.principal.credentialId}`;
      const absent = await references(randomUUID(), randomUUID());
      expect(absent).toEqual([
        "invalid_causation_message",
        "invalid_correlation_message",
        "invalid_causation_message",
      ]);
      expect(await references(a.message_id, a.approval_id)).toEqual(absent);
    }
    await f.admin`update private.credentials set scopes=private.contact_scopes() where id=${bearer.principal.credentialId}`;
    expect(await references(a.message_id, a.approval_id)).toEqual([
      "ok",
      "ok",
      "ok",
    ]);
  }));

test("request A constrains B, an approval without a cause, request C and a chain longer than 32 transitions", () =>
  fixture(async (f) => {
    const actor = (await f.joinContact()).principal;
    const a = await createRequest(f, actor);
    const b = await createRequest(f, actor, a.message_id);
    const approval = await f.tenant(
      (tx) => requestApproval(tx, f, randomUUID(), b.request_id),
      actor,
    );
    const c = await createRequest(f, actor, approval.message_id);
    expect([a.outcome, b.outcome, approval.outcome, c.outcome]).toEqual([
      "ok",
      "ok",
      "ok",
      "ok",
    ]);
    expect(
      await f.tenant(async (tx) =>
        first(
          await tx`select outcome from private.set_policy_in_tx('request',null,null,${a.request_id},0,
    '{"wakeMode":"manual","maxHopDepth":2}')`,
        ),
      ),
    ).toEqual({ outcome: "ok" });
    expect(
      await f.tenant(async (tx) =>
        first(
          await tx`select wake_mode,max_hop_depth from private.get_effective_policy_in_tx(${f.conv},${c.request_id})`,
        ),
      ),
    ).toEqual({ wake_mode: "manual", max_hop_depth: 2 });
    await expect(append(f, actor, c.message_id, null)).rejects.toMatchObject({
      code: "NB409",
      message: "policy_budget_exceeded:hop_depth:3:2",
    });
    const ids = Array.from({ length: 256 }, () => randomUUID());
    await f.admin`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,
    payload_hash,blocks,kind,request_id,correlation_id,causation_id)
    select id,${f.ws},${f.conv},${actor.participantId},100+n,id::text,repeat('a',64),
      jsonb_build_array(jsonb_build_object('type','text','text','Update'),jsonb_build_object('type','request_ref',
        'requestId',${c.request_id}::uuid,'action','respond','status','submitted')),
      'response',${c.request_id},${c.request_id},lag(id,1,${c.message_id}::uuid) over(order by n)
    from unnest(${ids}::uuid[]) with ordinality chain(id,n)`;
    const trace = (index: number) =>
      f.admin.begin(async (tx) => {
        const id = ids[index];
        if (id === undefined) throw new Error("Missing chain link");
        await tx`select set_config('nech.workspace_id',${f.ws},true)`;
        return first(
          await tx`select private.collect_chain_request_ids(${f.ws},${f.conv},${id},null,null) ids`,
        ).ids;
      });
    const expected = [a.request_id, b.request_id, c.request_id].sort();
    expect(await trace(35)).toEqual(expected);
    expect(await trace(251)).toEqual(expected);
    await expect(trace(252)).rejects.toMatchObject({ code: "54000" });
  }));

test("a full connection gets a pointer on release and a redacted full payload on a normal deleted reply", () =>
  fixture(async (f) => {
    const h = hook();
    const member = randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,display_name) values (${member},${f.ws},'agent','member','Receiver')`;
    await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider,status,destination_url)
      values(${h.connectionId},${f.ws},${member},'webhook','custom','active',${h.destinationUrl})`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
      values(${f.ws},${f.conv},${member},'member')`;
    await f.admin`insert into private.connection_secrets(workspace_id,connection_id,purpose,version,key_id,iv,ciphertext,auth_tag)
    values (${f.ws},${h.connectionId},'outbound_sign',1,'fixture',${h.iv},${h.ciphertext},${h.authTag})`;
    await channelPolicy(f, 0, "all_messages", true);
    const source = await f.post();
    expect(await expand(f, source.outbox)).toEqual({
      outcome: "expanded",
      target_count: 0,
    });
    const held = first(
      await f.admin<
        { id: string }[]
      >`select id from private.held_wakes where workspace_id=${f.ws}`,
    );
    expect(
      await f.worker("", async (tx) =>
        first(
          await tx`select outcome from private.release_held_wake_in_tx(${held.id})`,
        ),
      ),
    ).toEqual({ outcome: "forbidden" });
    const released = await f.tenant(async (tx) =>
      first(
        await tx<
          { outcome: string; outbox_id: string }[]
        >`select * from private.release_held_wake_admin_in_tx(${h.connectionId},${f.conv})`,
      ),
    );
    expect(released.outcome).toBe("released");
    const lease = await claim(f, released.outbox_id);
    expect(await payload(f, released.outbox_id, lease)).toMatchObject({
      payload_mode: "pointer",
      message_json: null,
      pointer_json: { messageId: source.id },
    });
    await channelPolicy(f, 1, "all_messages");
    const reply = await append(f, f.human, source.id, source.id);
    must(
      await deleteMessage(f.db, f.human, {
        conversationId: f.conv,
        messageId: must(parseMessageId(reply.message_id)),
      }),
    );
    const direct = await claim(f, reply.outbox_id);
    expect(await payload(f, reply.outbox_id, direct)).toMatchObject({
      payload_mode: "full",
      pointer_json: null,
      message_json: {
        id: reply.message_id,
        correlationId: null,
        causationId: null,
        blocks: [],
      },
    });
  }));

test("an automatic transition charges the budget without a hop, and the next send rolls back", () =>
  fixture(async (f) => {
    const actor = (await f.joinContact()).principal;
    const r = await createRequest(f, actor);
    const target = await f.tenant(async (tx) =>
      first(
        await tx<
          { outcome: string; message_id: string }[]
        >`select outcome,message_id
    from private.transition_request_in_tx(${r.request_id},'accept',${randomUUID()},null,null,null,null)`,
      ),
    );
    expect(target.outcome).toBe("ok");
    expect(
      await f.tenant(async (tx) =>
        first(
          await tx`select outcome from private.set_policy_in_tx('workspace',null,null,null,0,
    '{"maxWorkflowMessages":1}')`,
        ),
      ),
    ).toEqual({ outcome: "ok" });
    const cancelled = await f.tenant(
      async (tx) =>
        first(
          await tx<
            { outcome: string; message_id: string }[]
          >`select outcome,message_id
    from private.transition_request_in_tx(${r.request_id},'cancel',${randomUUID()},'Stop',null,null,null)`,
        ),
      actor,
    );
    expect(cancelled.outcome).toBe("ok");
    const parent = first(
      await f.admin`select m.hop_depth,m.workflow_key,b.automatic_count from public.messages m
    join private.workflow_budgets b on b.workspace_id=m.workspace_id and b.correlation_key=m.workflow_key where m.id=${cancelled.message_id}`,
    );
    expect(parent).toEqual({
      hop_depth: 0,
      workflow_key: target.message_id,
      automatic_count: 1,
    });
    await expect(
      append(f, actor, cancelled.message_id, null),
    ).rejects.toMatchObject({
      code: "NB409",
      message: "policy_budget_exceeded:workflow_budget:2:1",
    });
  }));

test("a request replay checks current read access to its cause before returning the original request", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    const cause = await f.post();
    const key = randomUUID();
    const send = () => createRequest(f, principal, cause.id, key);
    const request = await send();
    expect(request.outcome).toBe("ok");
    expect(await send()).toEqual({ ...request, outbox_id: null });
    await f.admin`update private.credentials set scopes=array_remove(scopes,'messages:read') where id=${principal.credentialId}`;
    expect(await send()).toEqual({
      outcome: "invalid_causation_message",
      request_id: null,
      message_id: null,
      outbox_id: null,
    });
  }));
