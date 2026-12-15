import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import type { ParticipantPrincipal } from "@nech/auth";
import type postgres from "postgres";
import { first, fixture, type Fixture } from "./b17-schema-counts.test";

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

async function consume(
  tx: postgres.TransactionSql,
  id: string,
  key: string = randomUUID(),
  action = "publish",
) {
  return first(
    await tx`select * from private.consume_approval_in_tx(${id},${action},${parameterHash},null,null,${key})`,
  );
}

async function expand(f: Fixture, outbox: string) {
  return f.worker(outbox, async (tx) =>
    first(
      await tx`select outcome,target_count from private.expand_outbox_in_tx(${outbox})`,
    ),
  );
}

type Action = (tx: postgres.TransactionSql) => Promise<string>;
type Session = (action: Action) => Promise<string>;

async function pair(
  firstSession: Session,
  firstAction: Action,
  secondSession: Session,
  secondAction: Action,
  firstAdvisoryKey?: number,
) {
  const ready = Promise.withResolvers<number>();
  const start = Promise.withResolvers<void>();
  const waiter = secondSession(async (tx) => {
    await tx`set local lock_timeout='2s'`;
    ready.resolve(
      first(await tx<{ pid: number }[]>`select pg_backend_pid() pid`).pid,
    );
    await start.promise;
    return secondAction(tx);
  });
  const holder = firstSession(async (tx) => {
    await tx`set local lock_timeout='2s'`;
    const pid = await ready.promise;
    const value = await firstAction(tx);
    start.resolve();
    const deadline = performance.now() + 1500;
    while (performance.now() < deadline) {
      const blocked = first(
        await tx`select exists(select 1 from pg_locks where pid=${pid} and not granted
        and pg_backend_pid()=any(pg_blocking_pids(pid))) waiting`,
      );
      if (blocked.waiting === true) {
        if (firstAdvisoryKey !== undefined) {
          const locks =
            await tx`select objid::integer as key,granted from pg_locks
            where pid=${pid} and locktype='advisory' and classid=9195`;
          expect(Array.from(locks)).toEqual([
            { key: firstAdvisoryKey, granted: false },
          ]);
        }
        return value;
      }
    }
    throw new Error("Expected the second transaction to wait for the first");
  }).finally(() => start.resolve());
  const results = await Promise.allSettled([holder, waiter]);
  for (const result of results) {
    if (result.status === "rejected") {
      expect(result.reason).not.toMatchObject({ code: "40P01" });
      expect(result.reason).not.toMatchObject({ code: "55P03" });
      throw result.reason;
    }
  }
  return Promise.all([holder, waiter]);
}

async function connect(f: Fixture, ids: readonly string[]) {
  for (const id of ids) {
    const member = randomUUID();
    await f.admin`insert into public.participants(workspace_id,id,kind,role,display_name)
      values(${f.ws},${member},'agent','member',${"Bot " + id})`;
    await f.admin`insert into public.connections(id,workspace_id,participant_id,transport,provider,status,destination_url)
      values(${id},${f.ws},${member},'webhook','custom','active','https://hooks.acme-agent.dev/events')`;
    await f.admin`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
      values(${f.ws},${f.conv},${member},'member')`;
  }
}

test("[control:b19-lock-order] eight pairs serialize approval, policy, request, expansion, release and revoke writes", async () => {
  await fixture(async (f) => {
    const { principal } = await f.joinContact();
    const owner: Session = (task) => f.tenant(task);
    const requester: Session = (task) => f.tenant(task, principal);
    const key = randomUUID();
    const create: Action = async (tx) => {
      const a = await requestApproval(tx, f, key);
      return a.outcome + ":" + String(a.replayed);
    };
    expect(await pair(requester, create, requester, create)).toEqual([
      "ok:false",
      "ok:true",
    ]);
    const a = first(
      await f.admin<
        { id: string }[]
      >`select id from public.approvals where workspace_id=${f.ws}`,
    );
    const approve: Action = async (tx) => (await decide(tx, a.id)).outcome;
    expect(await pair(owner, approve, owner, approve)).toEqual([
      "ok",
      "approval_stale",
    ]);
    const use: Action = async (tx) => (await consume(tx, a.id)).outcome;
    const changePolicy: Action = async (tx) =>
      first(
        await tx`select outcome from private.set_policy_in_tx('workspace',null,null,null,0,'{"maxHopDepth":2}')`,
      ).outcome;
    expect(await pair(requester, use, owner, changePolicy)).toEqual([
      "consumed",
      "ok",
    ]);
    const next = await f.tenant(
      (tx) => requestApproval(tx, f, randomUUID()),
      principal,
    );
    expect(await f.tenant((tx) => decide(tx, next.approval_id))).toMatchObject({
      status: "approved",
    });
    const useNext: Action = async (tx) =>
      (await consume(tx, next.approval_id)).outcome;
    expect(await pair(requester, useNext, requester, useNext)).toEqual([
      "consumed",
      "approval_stale",
    ]);
    const r = await createRequest(f, principal);
    const linked = await f.tenant(
      (tx) => requestApproval(tx, f, randomUUID(), r.request_id),
      principal,
    );
    expect(
      await f.tenant((tx) => decide(tx, linked.approval_id)),
    ).toMatchObject({ status: "approved" });
    const decline: Action = async (tx) =>
      first(
        await tx`select outcome from private.transition_request_in_tx(
       ${r.request_id},'decline',${randomUUID()},'No',null,null,null)`,
      ).outcome;
    const useLinked: Action = async (tx) =>
      (await consume(tx, linked.approval_id)).reason;
    expect(await pair(owner, decline, requester, useLinked)).toEqual([
      "ok",
      "linked_terminal",
    ]);
  });

  await fixture(async (f) => {
    const connection = randomUUID();
    await connect(f, [connection]);
    await f.tenant(
      async (tx) =>
        tx`select * from private.set_policy_in_tx('channel',${f.conv},null,null,0,'{"wakeMode":"all_messages","paused":true}')`,
    );
    const initial = await f.post();
    expect(await expand(f, initial.outbox)).toEqual({
      outcome: "expanded",
      target_count: 0,
    });
    const held = first(
      await f.admin<
        { id: string }[]
      >`select id from private.held_wakes where workspace_id=${f.ws}`,
    );
    const next = await f.post();
    const worker: Session = (task) => f.worker(next.outbox, task);
    const releaseWorker: Session = (task) =>
      f.worker("", async (tx) => {
        await tx`select set_config('nech.held_wake_id',${held.id},true)`;
        return task(tx);
      });
    const expandNext: Action = async (tx) =>
      first(
        await tx`select outcome from private.expand_outbox_in_tx(${next.outbox})`,
      ).outcome;
    const release: Action = async (tx) =>
      first(
        await tx`select outcome from private.release_held_wake_in_tx(${held.id})`,
      ).outcome;
    expect(await pair(worker, expandNext, releaseWorker, release)).toEqual([
      "expanded",
      "held",
    ]);
    expect(
      first(
        await f.admin`select latest_message_id,held_count from private.held_wakes where id=${held.id}`,
      ),
    ).toEqual({ latest_message_id: next.id, held_count: 2 });
    const owner: Session = (task) => f.tenant(task);
    const revoke: Action = async (tx) =>
      first(
        await tx`select outcome from private.revoke_connection_in_tx(${connection},'Retire')`,
      ).outcome;
    expect(await pair(releaseWorker, release, owner, revoke)).toEqual([
      "held",
      "ok",
    ]);
    expect(await releaseWorker(release)).toBe("dropped");
  });

  await fixture(async (f) => {
    const ids = [
      "00000000-0000-4000-8000-000000062280",
      "00000000-0000-4000-8000-000000100000",
      "00000000-0000-4000-8000-000000224720",
    ];
    try {
      await connect(f, ids);
      await f.enableAllMessages();
      const a = await f.post();
      const b = await f.post();
      const run =
        (outbox: string): Session =>
        (task) =>
          f.worker(outbox, task);
      const signedKeys = [-1820172438, 1902560711] as const;
      const fanout =
        (outbox: string): Action =>
        async (tx) => {
          const result = first(
            await tx`select outcome,target_count from private.expand_outbox_in_tx(${outbox})`,
          );
          expect(result).toEqual({ outcome: "expanded", target_count: 3 });
          const locks = await tx<
            { key: number }[]
          >`select objid::integer as key from pg_locks
          where pid=pg_backend_pid() and locktype='advisory' and classid=9195 and granted order by objid::integer`;
          expect(locks.map((x) => x.key)).toEqual([...signedKeys]);
          return result.outcome;
        };
      expect(
        await pair(
          run(a.outbox),
          fanout(a.outbox),
          run(b.outbox),
          fanout(b.outbox),
          signedKeys[0],
        ),
      ).toEqual(["expanded", "expanded"]);
      const delivered = await f.admin<
        { connection_id: string; total: number }[]
      >`select connection_id,count(*)::int total from public.deliveries
        where workspace_id=${f.ws} group by connection_id order by connection_id`;
      expect(Array.from(delivered)).toEqual(
        ids.map((connection_id) => ({ connection_id, total: 2 })),
      );
    } finally {
      await f.admin`delete from public.deliveries where workspace_id=${f.ws} and connection_id=any(${ids}::uuid[])`;
      await f.admin`delete from public.connections where workspace_id=${f.ws} and id=any(${ids}::uuid[])`;
    }
  });
});
