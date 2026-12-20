import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { PARTICIPANT_SCOPES, type ParticipantPrincipal } from "@nech/auth";
import { CONTACT_SCOPES } from "@nech/domain";
import type postgres from "postgres";
import { first, fixture, type Fixture } from "./b17-schema-counts.test";

export const parameterHash =
  "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

export async function createRequest(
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

export async function requestApproval(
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

export async function decide(
  tx: postgres.TransactionSql,
  id: string,
  key: string = randomUUID(),
) {
  return first(
    await tx`select outcome, reason, status, replayed from private.decide_approval_in_tx(${id},'approve',null,${key})`,
  );
}

export async function consume(
  tx: postgres.TransactionSql,
  id: string,
  key: string = randomUUID(),
  action = "publish",
) {
  return first(
    await tx`select * from private.consume_approval_in_tx(${id},${action},${parameterHash},null,null,${key})`,
  );
}

test("[control:b19-scope-lists] OAuth and invitation scopes match both SQL allowlists in order", () =>
  fixture(async (f) => {
    const scopes = first(
      await f.admin`select private.participant_scopes() people,private.contact_scopes() contacts`,
    );
    expect(scopes).toEqual({
      people: [...PARTICIPANT_SCOPES],
      contacts: [...CONTACT_SCOPES],
    });
    expect([
      PARTICIPANT_SCOPES.length,
      PARTICIPANT_SCOPES.join(" ").length,
      CONTACT_SCOPES.length,
      CONTACT_SCOPES.join(" ").length,
    ]).toEqual([17, 256, 12, 178]);
    const c = await f.joinContact();
    expect(
      first(await f.admin`select scopes from public.contacts where id=${c.id}`)
        .scopes,
    ).toEqual([...CONTACT_SCOPES]);
  }));

test("[control:b19-approval-sql] TTL bounds, omitted lifetime, visible requester and strict single use", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    const ask = (ttl: number | null) =>
      f.tenant(
        (tx) => requestApproval(tx, f, randomUUID(), null, ttl),
        principal,
      );
    for (const ttl of [299, 300, 604800, 604801]) {
      const row = await ask(ttl);
      if (ttl === 299 || ttl === 604801) {
        expect(row).toMatchObject({
          outcome: "invalid_input",
          approval_id: null,
          message_id: null,
        });
      } else {
        expect(row.outcome).toBe("ok");
        expect(
          first(
            await f.admin`select extract(epoch from expires_at-created_at)::int ttl from public.approvals where id=${row.approval_id}`,
          ).ttl,
        ).toBe(ttl);
      }
    }
    for (const ttl of [86400, 3600]) {
      if (ttl === 3600)
        expect(
          await f.tenant(async (tx) =>
            first(
              await tx`select outcome,version from private.set_policy_in_tx('workspace',null,null,null,0,'{"maxApprovalTtlSeconds":3600}')`,
            ),
          ),
        ).toEqual({ outcome: "ok", version: 1 });
      const omitted = await f.tenant(
        async (tx) =>
          first(
            await tx<
              { approval_id: string }[]
            >`select approval_id from private.request_approval_in_tx(
      ${f.conv},${f.owner},'publish','{}',${parameterHash},'Review','Publish',${randomUUID()})`,
          ),
        principal,
      );
      expect(
        first(
          await f.admin`select extract(epoch from expires_at-created_at)::int ttl from public.approvals where id=${omitted.approval_id}`,
        ).ttl,
      ).toBe(ttl);
    }
    const row = await ask(300);
    const id = row.approval_id;
    expect(await f.tenant((tx) => decide(tx, id), principal)).toMatchObject({
      outcome: "forbidden",
    });
    expect(await f.tenant((tx) => consume(tx, id))).toEqual({
      outcome: "forbidden",
      reason: null,
    });
    const hidden = (await f.joinContact()).principal;
    for (const target of [id, randomUUID()]) {
      expect(await f.tenant((tx) => consume(tx, target), hidden)).toEqual({
        outcome: "approval_unavailable",
        reason: null,
      });
    }
    const key = randomUUID();
    expect(await f.tenant((tx) => decide(tx, id, key))).toEqual({
      outcome: "ok",
      status: "approved",
      reason: null,
      replayed: false,
    });
    expect(await f.tenant((tx) => decide(tx, id, key))).toEqual({
      outcome: "ok",
      status: "approved",
      reason: null,
      replayed: true,
    });
    expect(
      await f.tenant((tx) => consume(tx, id, key, "changed"), principal),
    ).toEqual({ outcome: "approval_stale", reason: "binding_mismatch" });
    expect(await f.tenant((tx) => consume(tx, id, key), principal)).toEqual({
      outcome: "consumed",
      reason: null,
    });
    for (const [retry, action] of [
      [key, "publish"],
      [key, "changed"],
      [randomUUID(), "publish"],
    ] as const) {
      expect(
        await f.tenant((tx) => consume(tx, id, retry, action), principal),
      ).toEqual({ outcome: "approval_stale", reason: "consumed" });
    }
    expect(
      first(
        await f.admin`select a.status,a.consume_idempotency_key,count(d.id)::int decisions from public.approvals a
    join public.approval_decisions d on d.approval_id=a.id where a.id=${id} group by a.id`,
      ),
    ).toEqual({
      status: "consumed",
      consume_idempotency_key: key,
      decisions: 1,
    });
    await expect(
      f.admin`update public.approvals set status='approved',consumed_at=null,terminal_at=null,consume_idempotency_key=null where id=${id}`,
    ).rejects.toMatchObject({ code: "42501" });
  }));

async function crossExpiry(
  f: Fixture,
  actor: ParticipantPrincipal,
  operation: "decide" | "consume",
) {
  const id = randomUUID();
  const request =
    operation === "consume" ? await createRequest(f, actor) : null;
  if (request !== null) expect(request.outcome).toBe("ok");
  const requestId = request?.request_id ?? null;
  const status = operation === "decide" ? "pending" : "approved";
  const started = Promise.withResolvers<number>();
  const pending = Promise.withResolvers<void>();
  const action = f.tenant(
    async (tx) => {
      await tx`set local lock_timeout='2s'`;
      started.resolve(
        first(await tx<{ pid: number }[]>`select pg_backend_pid() pid`).pid,
      );
      await pending.promise;
      return operation === "decide" ? decide(tx, id) : consume(tx, id);
    },
    operation === "decide" ? f.human : actor,
  );
  const pid = await started.promise;
  await f.admin.begin(async (tx) => {
    if (operation === "decide")
      await tx`select id from public.conversations where id=${f.conv} for no key update`;
    else
      await tx`select id from public.requests where id=${requestId} for no key update`;
    await f.admin`insert into public.approvals(id,workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
      action,parameters,parameters_sha256,reason,consequences,status,request_id,create_idempotency_key,create_payload_hash,created_at,expires_at)
      select ${id},${f.ws},${f.conv},${actor.participantId},${f.owner},'publish','{}',${parameterHash},'Review','Publish',${status},${requestId},
      ${randomUUID()},${parameterHash},t-interval '300 seconds',t from (select clock_timestamp()+interval '350 milliseconds' t) clock`;
    await f.admin`insert into public.messages(workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks,kind,approval_id,correlation_id,policy_request_id)
      values(${f.ws},${f.conv},${actor.participantId},${request === null ? 1 : 2},${randomUUID()},${parameterHash},'[{"type":"text","text":"Review"}]','approval_request',${id},${id},${requestId})`;
    pending.resolve();
    let waiting = false;
    let expired = false;
    const deadline = performance.now() + 1500;
    while (!expired && performance.now() < deadline) {
      const state = first(
        await tx`select exists(select 1 from pg_locks where pid=${pid} and not granted
        and pg_backend_pid()=any(pg_blocking_pids(pid))) waiting,clock_timestamp()>=expires_at expired from public.approvals where id=${id}`,
      );
      if (state.waiting === true && state.expired === false) waiting = true;
      expired = state.expired === true;
    }
    expect({ waiting, expired }).toEqual({ waiting: true, expired: true });
  });
  expect(await action).toMatchObject({
    outcome: "approval_stale",
    reason: "expired",
  });
  expect(
    first(
      await f.admin`select status,terminal_at>=expires_at expired,consumed_at,
    (select count(*)::int from public.approval_decisions where approval_id=${id}) decisions from public.approvals where id=${id}`,
    ),
  ).toEqual({
    status: "expired",
    expired: true,
    consumed_at: null,
    decisions: 0,
  });
}

for (const operation of ["decide", "consume"] as const) {
  test(operation + " checks expiry after the last blocking lock", () =>
    fixture(async (f) => {
      const contact = await f.joinContact();
      await crossExpiry(f, contact.principal, operation);
    }),
  );
}

test("the worker resolves due approvals and expires only an unlocked row with a matching claim", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    const id = randomUUID();
    await f.admin`insert into public.approvals(id,workspace_id,conversation_id,requester_participant_id,
      required_approver_participant_id,action,parameters,parameters_sha256,reason,consequences,create_idempotency_key,
      create_payload_hash,created_at,expires_at)
      values(${id},${f.ws},${f.conv},${principal.participantId},${f.owner},'publish','{}',${parameterHash},'Review','Publish',
        ${randomUUID()},${parameterHash},'2000-01-01 00:00:00Z','2000-01-01 00:05:00Z')`;
    const due = async () =>
      Array.from(
        await f.workerDb`select workspace_id,approval_id from private.list_due_approvals_for_worker(
      '2000-01-01 00:04:59Z','00000000-0000-0000-0000-000000000000',500) where approval_id=${id}`,
      );
    const expected = { workspace_id: f.ws, approval_id: id };
    expect(await due()).toEqual([expected]);
    expect(
      first(
        await f.workerDb`select * from private.lookup_approval_for_worker(${f.ws},${id})`,
      ),
    ).toEqual(expected);
    expect(
      await f.workerDb`select * from private.lookup_approval_for_worker(${randomUUID()},${id})`,
    ).toHaveLength(0);
    const expire = (claim: string) =>
      f.worker("", async (tx) => {
        await tx`select set_config('nech.approval_id',${claim},true)`;
        return first(
          await tx`select * from private.expire_approval_in_tx(${id})`,
        );
      });
    expect(await expire(randomUUID())).toEqual({ outcome: "forbidden" });
    await f.admin.begin(async (tx) => {
      await tx`select id from public.approvals where id=${id} for no key update`;
      expect(await expire(id)).toEqual({ outcome: "busy" });
    });
    expect(await expire(id)).toEqual({ outcome: "expired" });
    expect(await expire(id)).toEqual({ outcome: "not_due" });
    expect(await due()).toEqual([]);
    expect(
      first(
        await f.admin`select count(*)::int events from public.audit_events
      where workspace_id=${f.ws} and entity_id=${id} and actor_kind='system_worker' and event_type='approval.expired'`,
      ),
    ).toEqual({ events: 1 });
  }));
