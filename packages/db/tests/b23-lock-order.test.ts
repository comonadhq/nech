import { expect, test } from "bun:test";
import type postgres from "postgres";
import { first, fixture, type Fixture } from "./b17-schema-counts.test";

async function contend(
  f: Fixture,
  holder: (ready: () => Promise<void>) => Promise<unknown>,
  waiter: (tx: postgres.TransactionSql) => Promise<string>,
  worker = false,
) {
  const release = Promise.withResolvers<void>();
  const acquired = Promise.withResolvers<void>();
  const holding = holder(async () => {
    acquired.resolve();
    await release.promise;
  });
  await Promise.race([holding, acquired.promise]);
  const started = Promise.withResolvers<number>();
  const invoke = async (tx: postgres.TransactionSql) => {
    const pid = first(
      await tx<{ pid: number }[]>`select pg_backend_pid() as pid`,
    ).pid;
    started.resolve(pid);
    return waiter(tx);
  };
  const waiting = worker ? f.worker("", invoke) : f.tenant(invoke);
  try {
    const pid = await started.promise;
    const deadline = performance.now() + 1500;
    let blocked = false;
    while (!blocked && performance.now() < deadline) {
      blocked =
        first(
          await f.admin`select cardinality(pg_blocking_pids(${pid}))>0 as blocked`,
        ).blocked === true;
    }
    expect(blocked).toBe(true);
  } finally {
    release.resolve();
    await holding;
  }
  return await waiting;
}

test("[control:b23-lock-order] entity, plan, storage and delivery locks allow both transactions to finish", () =>
  fixture(async (f) => {
    const contact = await f.joinContact();
    const approval = first(
      await f.tenant(
        (tx) =>
          tx<
            { approval_id: string; message_id: string; outcome: string }[]
          >`select outcome,approval_id,message_id from private.request_approval_in_tx(${f.conv},${f.owner},'publish','{}','44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a','Publish','Public','lock-order')`,
        contact.principal,
      ),
    );
    expect(approval.outcome).toBe("ok");
    const redact = await contend(
      f,
      (ready) =>
        f.tenant(async (tx) => {
          expect(
            first(
              await tx`select outcome from private.decide_approval_in_tx(${approval.approval_id},'approve',null,'decision')`,
            ).outcome,
          ).toBe("ok");
          await ready();
        }),
      async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.redact_correlated_message_in_tx(${approval.message_id},'other')`,
        ).outcome,
    );
    expect(redact).toBe("redacted");
    const publish = (tx: postgres.TransactionSql) =>
      tx<
        { version_id: string; artefact_id: string; outcome: string }[]
      >`select version_id,artefact_id,outcome from private.publish_artefact_version_in_tx(${crypto.randomUUID()},${crypto.randomUUID()},true,${f.conv},null,null,'Report',null,'report.txt','text/plain','text/plain',128,repeat('a',64),${crypto.randomUUID()})`;
    const stored = first(await f.tenant(publish));
    expect(stored.outcome).toBe("ok");
    await f.admin`update public.artefact_versions set scan_status='clean',scanned_at=now() where id=${stored.version_id}`;
    await f.admin`update public.artefacts set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id=${stored.artefact_id}`;
    const claim = await contend(
      f,
      (ready) =>
        f.tenant(async (tx) => {
          expect(
            first(
              await tx`select outcome from private.update_retention_settings_in_tx(30,30,90,365)`,
            ).outcome,
          ).toBe("updated");
          await ready();
        }),
      async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.claim_retained_blob_purge_in_tx(${stored.version_id})`,
        ).outcome,
      true,
    );
    expect(claim).toBe("claimed");
    const mark = await contend(
      f,
      (ready) =>
        f.tenant(async (tx) => {
          expect(first(await publish(tx)).outcome).toBe("ok");
          await ready();
        }),
      async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.mark_retained_blob_purged_in_tx(${stored.version_id})`,
        ).outcome,
      true,
    );
    expect(mark).toBe("marked");
    const post = await f.post();
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.request_workspace_deletion_in_tx()`,
        ),
      ).outcome,
    ).toBe("scheduled");
    await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.mark_workspace_storage_purged_in_tx(${f.ws})`,
        ),
      ).outcome,
    ).toBe("marked");
    const deleted = await contend(
      f,
      (ready) =>
        f.worker(post.outbox, async (tx) => {
          await tx`select * from private.expand_outbox_in_tx(${post.outbox})`;
          await ready();
        }),
      async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.finalize_workspace_deletion_in_tx(${f.ws})`,
        ).outcome,
      true,
    );
    expect(deleted).toBe("finalized");
  }));
