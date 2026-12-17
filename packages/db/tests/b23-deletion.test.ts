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
            { outcome: string; message_id: string }[]
          >`select outcome,message_id from private.create_request_in_tx(${f.conv},${f.owner},'Review','Content','{}',false,3600,null,null,'review')`,
        contact.principal,
      ),
    );
    expect(correlated.outcome).toBe("ok");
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
    await expect(f.post()).rejects.toThrow(
      "workspace_read_only:deletion_scheduled",
    );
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
