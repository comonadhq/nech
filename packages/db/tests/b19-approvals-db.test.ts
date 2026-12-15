import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { ParticipantPrincipal } from "@nech/auth";
import {
  cancelApprovalInTx,
  consumeApprovalInTx,
  decideApprovalInTx,
  requestApprovalInTx,
  withApprovalTransaction,
  getApprovalInTx,
} from "@nech/db";
import { first, fixture, must, type Fixture } from "./b17-schema-counts.test";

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

const binding = { action: "publish", parametersSha256: parameterHash };
async function request(
  f: Fixture,
  actor: ParticipantPrincipal,
  extra: {
    requestId?: string;
    artefactVersionId?: string;
    artefactSha256?: string;
  } = {},
) {
  const value = must(
    await withApprovalTransaction(f.db, actor, (tx) =>
      requestApprovalInTx(tx, {
        ...binding,
        ...extra,
        parameters: {},
        conversationId: f.conv,
        requiredApproverParticipantId: f.owner,
        reason: "Publish",
        consequences: "Public release",
        idempotencyKey: randomUUID(),
        expiresInSeconds: null,
      }),
    ),
  );
  return value.approvalId;
}
function decide(
  f: Fixture,
  approvalId: string,
  decision: "approve" | "decline" | "request_clarification" = "approve",
) {
  return withApprovalTransaction(f.db, f.human, (tx) =>
    decideApprovalInTx(tx, {
      approvalId,
      decision,
      idempotencyKey: randomUUID(),
    }),
  );
}
function consume(
  f: Fixture,
  actor: ParticipantPrincipal,
  approvalId: string,
  extra: {
    parametersSha256?: string;
    idempotencyKey?: string;
    artefactVersionId?: string;
    artefactSha256?: string;
  } = {},
) {
  return withApprovalTransaction(f.db, actor, (tx) =>
    consumeApprovalInTx(tx, {
      ...binding,
      approvalId,
      idempotencyKey: randomUUID(),
      ...extra,
    }),
  );
}
const stale = (reason: string) =>
  ({ ok: false, error: { _tag: "ApprovalStale", reason } }) as const;

test("[control:b19-approval-stale] stale consumes preserve the decision and the single-use receipt", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    const approvalId = await request(f, principal);
    expect(await consume(f, principal, approvalId)).toEqual(stale("pending"));
    must(await decide(f, approvalId, "request_clarification"));
    expect(await consume(f, principal, approvalId)).toEqual(
      stale("clarification_requested"),
    );
    must(await decide(f, approvalId));
    const idempotencyKey = randomUUID();
    const changed = { parametersSha256: "b".repeat(64), idempotencyKey };
    expect(await consume(f, principal, approvalId, changed)).toEqual(
      stale("binding_mismatch"),
    );
    expect(await consume(f, principal, approvalId, { idempotencyKey })).toEqual(
      { ok: true, value: { approvalId, status: "consumed" } },
    );
    for (const retry of [
      { idempotencyKey },
      changed,
      { ...changed, idempotencyKey: randomUUID() },
    ])
      expect(await consume(f, principal, approvalId, retry)).toEqual(
        stale("consumed"),
      );
    expect(
      first(
        await f.admin`select status,consume_idempotency_key,(select count(*)::int from public.approval_decisions where approval_id=${approvalId}) decisions from public.approvals where id=${approvalId}`,
      ),
    ).toEqual({
      status: "consumed",
      consume_idempotency_key: idempotencyKey,
      decisions: 2,
    });
  }));

test("declined, cancelled, linked terminal, shorter lifetime and blocked policies cannot consume", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    const link = await createRequest(f, principal);
    if (link.request_id === null) throw Error(link.outcome);
    const ids = [];
    for (const reason of [
      "declined",
      "cancelled",
      "linked_terminal",
      "policy_stricter",
      "policy_stricter",
    ] as const) {
      const approvalId = await request(
        f,
        principal,
        reason === "linked_terminal" ? { requestId: link.request_id } : {},
      );
      ids.push(approvalId);
      if (reason === "cancelled")
        must(
          await withApprovalTransaction(f.db, principal, (tx) =>
            cancelApprovalInTx(tx, { approvalId }),
          ),
        );
      else
        must(
          await decide(
            f,
            approvalId,
            reason === "declined" ? "decline" : "approve",
          ),
        );
      if (reason === "linked_terminal")
        expect(
          await f.tenant(
            async (tx) =>
              first(
                await tx`select outcome from private.transition_request_in_tx(${link.request_id},'cancel',${randomUUID()},'Stop',null,null,null)`,
              ),
            principal,
          ),
        ).toEqual({ outcome: "ok" });
      if (reason === "policy_stricter") {
        const version = ids.length - 4;
        const rules =
          version === 0
            ? { maxApprovalTtlSeconds: 3600 }
            : { blockedActions: ["publish"] };
        expect(
          await f.tenant(async (tx) =>
            first(
              await tx`select outcome from private.set_policy_in_tx('workspace',null,null,null,${version},${JSON.stringify(rules)}::text::jsonb)`,
            ),
          ),
        ).toEqual({ outcome: "ok" });
      }
      expect(await consume(f, principal, approvalId)).toEqual(stale(reason));
    }
    expect(
      Array.from(
        await f.admin`select status,count(*)::int n,count(consumed_at)::int consumed from public.approvals where workspace_id=${f.ws} group by status order by status`,
      ),
    ).toEqual([
      { status: "approved", n: 3, consumed: 0 },
      { status: "cancelled", n: 1, consumed: 0 },
      { status: "declined", n: 1, consumed: 0 },
    ]);
  }));

test("hidden approval and linked request anchors hide requester identity before the forbidden check", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    const link = await createRequest(f, principal);
    if (link.request_id === null) throw Error(link.outcome);
    const origin = await request(f, principal);
    const observer = (await f.joinContact()).principal;
    const hidden = await request(f, principal, { requestId: link.request_id });
    const visible = await request(f, principal);
    for (const approvalId of [origin, hidden, randomUUID()]) {
      const absent = {
        ok: false,
        error: { _tag: "ApprovalUnavailable", reason: "approval unavailable" },
      } as const;
      expect(await consume(f, observer, approvalId)).toEqual(absent);
      expect(
        await withApprovalTransaction(f.db, observer, (tx) =>
          getApprovalInTx(tx, { approvalId }),
        ),
      ).toEqual(absent);
      expect(
        await withApprovalTransaction(f.db, observer, (tx) =>
          cancelApprovalInTx(tx, { approvalId }),
        ),
      ).toEqual(absent);
    }
    expect(await consume(f, observer, visible)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
    expect(
      must(
        await withApprovalTransaction(f.db, observer, (tx) =>
          getApprovalInTx(tx, { approvalId: visible }),
        ),
      ),
    ).toMatchObject({ approvalId: visible, status: "pending" });
  }));

for (const operation of ["consume", "decide"] as const) {
  test(operation + " commits expiry after waiting on its last lock", () =>
    fixture(async (f) => {
      const { principal } = await f.joinContact();
      const approvalId = randomUUID();
      const link =
        operation === "consume" ? await createRequest(f, principal) : null;
      const requestId = link?.request_id ?? null;
      const start = Promise.withResolvers<void>();
      const ready = Promise.withResolvers<number>();
      const pending = withApprovalTransaction<unknown>(
        f.db,
        operation === "decide" ? f.human : principal,
        async (tx) => {
          const [pid] = await tx.execute(sql`select pg_backend_pid() as pid`);
          if (typeof pid?.pid !== "number") throw Error("missing backend pid");
          ready.resolve(pid.pid);
          await start.promise;
          const input = { approvalId, idempotencyKey: randomUUID() };
          return operation === "decide"
            ? decideApprovalInTx(tx, { ...input, decision: "approve" })
            : consumeApprovalInTx(tx, { ...input, ...binding });
        },
      );
      const pid = await ready.promise;
      await f.admin.begin(async (tx) => {
        if (operation === "decide")
          await tx`select id from public.conversations where id=${f.conv} for no key update`;
        else
          await tx`select id from public.requests where id=${requestId} for no key update`;
        await f.admin`insert into public.approvals(id,workspace_id,conversation_id,requester_participant_id,required_approver_participant_id,
 action,parameters,parameters_sha256,reason,consequences,status,request_id,create_idempotency_key,create_payload_hash,created_at,expires_at)
 select ${approvalId},${f.ws},${f.conv},${principal.participantId},${f.owner},'publish','{}',${parameterHash},'Review','Publish',${operation === "decide" ? "pending" : "approved"},${requestId},
 ${randomUUID()},${parameterHash},t-interval '300 seconds',t from (select clock_timestamp()+interval '400 milliseconds' t) clock`;
        await f.admin`insert into public.messages(workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks,kind,approval_id,correlation_id,policy_request_id)
 values(${f.ws},${f.conv},${principal.participantId},${link === null ? 1 : 2},${randomUUID()},${parameterHash},'[{"type":"text","text":"Review"}]','approval_request',${approvalId},${approvalId},${requestId})`;
        start.resolve();
        let waiting = false,
          expired = false;
        const deadline = performance.now() + 1500;
        while (expired === false && performance.now() < deadline) {
          const state = first(
            await tx`select exists(select 1 from pg_locks where pid=${pid} and not granted and pg_backend_pid()=any(pg_blocking_pids(pid))) waiting,clock_timestamp()>=expires_at expired from public.approvals where id=${approvalId}`,
          );
          if (state.waiting === true && state.expired === false) waiting = true;
          expired = state.expired === true;
        }
        expect({ waiting, expired }).toEqual({ waiting: true, expired: true });
      });
      expect(await pending).toEqual(stale("expired"));
      expect(
        first(
          await f.admin`select status,terminal_at>=expires_at expired,consumed_at,
 (select count(*)::int from public.approval_decisions where approval_id=${approvalId}) decisions from public.approvals where id=${approvalId}`,
        ),
      ).toEqual({
        status: "expired",
        expired: true,
        consumed_at: null,
        decisions: 0,
      });
    }),
  );
}

test("[control:b19-consume-race] two consumers serialize against artefact revocation in either commit order", () =>
  fixture(async (f) => {
    const { principal } = await f.joinContact();
    for (const revokeFirst of [false, true]) {
      const source = await f.post(),
        id = randomUUID(),
        version = randomUUID();
      await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id)
 values(${id},${f.ws},${f.conv},${f.owner},'Evidence',1,${source.id})`;
      await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash)
 values(${version},${f.ws},${f.conv},${id},1,${f.owner},'proof.md','text/markdown','text/markdown',128,repeat('a',64),'artefacts',${[f.ws, id, version].join("/")},'clean',now(),${randomUUID()},repeat('b',64))`;
      const artefact = {
        artefactVersionId: version,
        artefactSha256: "a".repeat(64),
      };
      const approvalId = await request(f, principal, artefact);
      must(await decide(f, approvalId));
      const firstReady = Promise.withResolvers<void>();
      const pids = [
        Promise.withResolvers<number>(),
        Promise.withResolvers<number>(),
      ] as const;
      const go = Promise.withResolvers<void>();
      const racers = ([0, 1, 2] as const).map(async (index) => {
        const revoke = index === (revokeFirst ? 0 : 1);
        return withApprovalTransaction<unknown>(
          f.db,
          revoke ? f.human : principal,
          async (tx) => {
            if (index !== 0) {
              const [row] = await tx.execute(sql`select pg_backend_pid() pid`);
              if (typeof row?.pid !== "number")
                throw Error("missing backend pid");
              pids[index === 1 ? 0 : 1].resolve(row.pid);
              await firstReady.promise;
            }
            const result = revoke
              ? await tx
                  .execute(
                    sql`select outcome from private.revoke_artefact_in_tx(${id}::uuid,1,'Withdraw')`,
                  )
                  .then((rows) => ({
                    ok: true as const,
                    value: rows[0]?.outcome,
                  }))
              : await consumeApprovalInTx(tx, {
                  ...binding,
                  ...artefact,
                  approvalId,
                  idempotencyKey: randomUUID(),
                });
            if (index === 0) {
              firstReady.resolve();
              await go.promise;
            }
            return result;
          },
        );
      });
      const ids = await Promise.all(pids.map((p) => p.promise));
      await firstReady.promise;
      let waiting = 0;
      const deadline = performance.now() + 1500;
      while (waiting !== 2 && performance.now() < deadline) {
        waiting = first(
          await f.admin<
            { n: number }[]
          >`select count(distinct pid)::int n from pg_locks where pid=any(${ids}::integer[]) and not granted and locktype='transactionid'`,
        ).n;
      }
      go.resolve();
      const results = await Promise.all(racers);
      expect(waiting).toBe(2);
      const revoked = { ok: true, value: "ok" } as const;
      const denied = stale("artefact_stale");
      expect(results).toEqual(
        revokeFirst
          ? [revoked, denied, denied]
          : [
              { ok: true, value: { approvalId, status: "consumed" } },
              revoked,
              stale("consumed"),
            ],
      );
      expect(
        first(
          await f.admin`select status,consumed_at is not null as consumed from public.approvals where id=${approvalId}`,
        ),
      ).toEqual(
        revokeFirst
          ? { status: "approved", consumed: false }
          : { status: "consumed", consumed: true },
      );
    }
  }));
