import { expect, test } from "bun:test";
import { fixture, first } from "./b17-schema-counts.test";

test("[control:b23-deletion-finalize] the owner can cancel during grace and the worker deletes a counted workspace after storage purge", () =>
  fixture(async (f) => {
    const request = () =>
      f.tenant(
        (tx) =>
          tx`select outcome from private.request_workspace_deletion_in_tx()`,
      );
    const cancel = () =>
      f.tenant(
        (tx) =>
          tx`select outcome from private.cancel_workspace_deletion_in_tx()`,
      );
    const mark = () =>
      f.worker(
        "",
        (tx) =>
          tx`select outcome from private.mark_workspace_storage_purged_in_tx(${f.ws})`,
      );
    const finalize = () =>
      f.worker(
        "",
        (tx) =>
          tx`select outcome,deleted_rows from private.finalize_workspace_deletion_in_tx(${f.ws})`,
      );
    const contact = await f.joinContact();
    const correlated = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; message_id: string; request_id: string }[]
          >`select outcome,message_id,request_id from private.create_request_in_tx(${f.conv},${f.owner},'Review','Content','{}',false,3600,null,null,'review')`,
        contact.principal,
      ),
    );
    expect(correlated.outcome).toBe("ok");
    const plan = JSON.stringify([
      {
        title: "Publish",
        body: "Send after review",
        claimable: true,
        requiresReview: false,
        expiresInSeconds: 3600,
        dependsOnRequestIds: [correlated.request_id],
      },
    ]);
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.create_request_plan_in_tx(${f.conv},'after-review',${plan}::text::jsonb,false)`,
        ),
      ).outcome,
    ).toBe("ok");
    const message = await f.post();
    const label = (value: string) =>
      f.tenant(
        (tx) =>
          tx`select outcome from private.set_thread_label_in_tx(${message.id},'invoice',${value})`,
      );
    expect(first(await label("pending")).outcome).toBe("ok");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.change_message_reaction_in_tx(${message.id}, '👍', true)`,
        ),
      ).outcome,
    ).toBe("ok");
    await f.admin`update public.participants set role='admin' where id=${f.owner}`;
    expect(first(await request()).outcome).toBe("forbidden");
    await f.admin`update public.participants set role='owner' where id=${f.owner}`;
    expect(first(await request()).outcome).toBe("scheduled");
    expect(
      first(
        await f.admin`select deletion_due_at-deletion_scheduled_at=interval '7 days' as grace, private.is_workspace_writable(id) as writable from public.workspaces where id=${f.ws}`,
      ),
    ).toMatchObject({ grace: true, writable: false });
    expect(first(await mark()).outcome).toBe("not_due");
    expect(first(await cancel()).outcome).toBe("canceled");
    expect(
      first(
        await f.admin`select private.is_workspace_writable(${f.ws}) as writable`,
      ).writable,
    ).toBe(true);
    expect(first(await request()).outcome).toBe("scheduled");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.create_workspace_export_in_tx('grace')`,
        ),
      ).outcome,
    ).toBe("created");
    await expect(label("paid")).rejects.toThrow(
      "workspace_read_only:deletion_scheduled",
    );
    await expect(f.post()).rejects.toThrow(
      "workspace_read_only:deletion_scheduled",
    );
    await expect(
      f.tenant(
        (tx) =>
          tx`select outcome from private.change_message_reaction_in_tx(${message.id}, '👀', true)`,
      ),
    ).rejects.toThrow("workspace_read_only:deletion_scheduled");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.list_audit_events_in_tx(null,null,null,null,null,null,null,null,null,1)`,
        ),
      ).outcome,
    ).toBe("ok");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.redact_correlated_message_in_tx(${correlated.message_id},'other')`,
        ),
      ).outcome,
    ).toBe("redacted");
    for (const setting of ["", "finalize"]) {
      await expect(
        f.admin.begin(async (tx) => {
          await tx`select set_config('nech.compliance_op',${setting},true)`;
          await tx`delete from public.audit_events where workspace_id=${f.ws}`;
        }),
      ).rejects.toThrow("audit_events is append-only");
    }
    await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
    expect(first(await cancel()).outcome).toBe("too_late");
    expect(first(await finalize()).outcome).toBe("storage_pending");
    expect(first(await mark()).outcome).toBe("marked");
    expect(first(await mark()).outcome).toBe("already_marked");
    const scoped = await f.admin<
      { table_schema: string; table_name: string }[]
    >`select c.table_schema,c.table_name from information_schema.columns c join information_schema.tables t using(table_schema,table_name) where c.column_name='workspace_id' and c.table_schema in ('public','private') and t.table_type='BASE TABLE'`;
    let total = 1;
    for (const table of scoped) {
      const [row] =
        await f.admin`select count(*)::int as rows from ${f.admin(table.table_schema)}.${f.admin(table.table_name)} where workspace_id=${f.ws}`;
      total += Number(row?.rows);
    }
    expect(first(await finalize())).toMatchObject({
      outcome: "finalized",
      deleted_rows: String(total),
    });
    expect(first(await finalize()).outcome).toBe("already_deleted");
    expect(
      first(
        await f.admin`select deleted_rows from private.workspace_deletion_receipts where workspace_id=${f.ws}`,
      ).deleted_rows,
    ).toBe(String(total));
  }));

test("workspace deletion waits for active handoff exports and fences due handoff export claims and completion", () =>
  fixture(async (f) => {
    const recipient = await f.joinContact();
    const handoff = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; handoff_id: string }[]
          >`select outcome,handoff_id from private.create_handoff_in_tx(${f.conv},${recipient.participantId},null,'Title','Objective','Summary','Result','[]','[]','[]','[]','[]','handoff-del')`,
      ),
    );
    expect(handoff.outcome).toBe("ok");
    const firstExport = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'handoff-exp-1')`,
      ),
    );
    const secondExport = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'handoff-exp-2')`,
      ),
    );
    expect(firstExport.outcome).toBe("ok");
    expect(secondExport.outcome).toBe("ok");
    const claim = first(
      await f.worker(
        "",
        (tx) =>
          tx<
            { outcome: string; lease_token: string }[]
          >`select outcome,lease_token from private.claim_handoff_export_in_tx(${firstExport.export_id},90)`,
        firstExport.export_id,
      ),
    );
    expect(claim.outcome).toBe("claimed");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.request_workspace_deletion_in_tx()`,
        ),
      ).outcome,
    ).toBe("scheduled");
    await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
    const dueDeletions = await f.worker(
      "",
      (tx) =>
        tx<
          { workspace_id: string }[]
        >`select workspace_id from private.list_due_workspace_deletions_in_tx(100)`,
    );
    expect(dueDeletions.some((row) => row.workspace_id === f.ws)).toBe(false);
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.mark_workspace_storage_purged_in_tx(${f.ws})`,
        ),
      ).outcome,
    ).toBe("busy");
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.finalize_workspace_deletion_in_tx(${f.ws})`,
        ),
      ).outcome,
    ).toBe("busy");
    const listedHandoffs =
      await f.admin`select handoff_export_id from private.list_due_handoff_exports_for_worker(now(),null,200)`;
    expect(
      listedHandoffs.some(
        (row) => row.handoff_export_id === secondExport.export_id,
      ),
    ).toBe(false);
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_handoff_export_in_tx(${secondExport.export_id},90)`,
          secondExport.export_id,
        ),
      ).outcome,
    ).toBe("already_terminal");
    expect(
      first(
        await f.admin`select status,error_reason from public.handoff_exports where id=${secondExport.export_id}`,
      ),
    ).toEqual({ status: "failed", error_reason: "workspace_deletion_due" });
    const completed = first(
      await f.worker(
        "",
        (tx) =>
          tx<
            { outcome: string; status: string; artefact_id: string | null }[]
          >`select outcome,status,artefact_id from private.complete_handoff_export_in_tx(${firstExport.export_id},${claim.lease_token},'ready',${crypto.randomUUID()},${crypto.randomUUID()},'Handoff export','handoff.zip',${"a".repeat(64)},${"b".repeat(64)},128,0,null,15,false,false,array[]::uuid[],array[]::uuid[])`,
        firstExport.export_id,
      ),
    );
    expect(completed).toEqual({
      outcome: "committed",
      status: "failed",
      artefact_id: null,
    });
    expect(
      first(
        await f.admin`select status,error_reason from public.handoff_exports where id=${firstExport.export_id}`,
      ),
    ).toEqual({ status: "failed", error_reason: "workspace_deletion_due" });
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.mark_workspace_storage_purged_in_tx(${f.ws})`,
        ),
      ).outcome,
    ).toBe("marked");
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.finalize_workspace_deletion_in_tx(${f.ws})`,
        ),
      ).outcome,
    ).toBe("finalized");
  }));
