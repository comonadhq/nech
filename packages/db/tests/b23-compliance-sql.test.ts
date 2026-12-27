import { readPartOfMigration } from "./redaction-fixture";
import { expect, test } from "bun:test";
import { authenticateHumanJwt, type HandoffExportId } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  listDueHandoffExportsForWorker,
} from "@nech/db";
import { fixture, first, must, type Fixture } from "./b17-schema-counts.test";
import {
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

test("[control:b23-export-fence] only the winning attempt publishes an export", () =>
  fixture(async (f) => {
    const create = (key: string) =>
      f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.create_workspace_export_in_tx(${key})`,
      );
    const created = first(await create("first"));
    expect(created.outcome).toBe("created");
    expect(first(await create("second")).outcome).toBe("busy");
    const id = created.export_id;
    await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
    const claim = () =>
      f.worker(
        "",
        (tx) =>
          tx`select outcome,export_id,lease_token,storage_object_key from private.claim_workspace_export_in_tx(120)`,
      );
    expect(first(await claim())).toEqual({
      outcome: "claimed",
      export_id: id,
      lease_token: 1,
      storage_object_key: f.ws + "/exports/" + id + "/1.zip",
    });
    const peer = crypto.randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${peer},${f.ws},'human','member',${crypto.randomUUID()},'Peer')`;
    for (const { owner, title } of [
      { owner: f.owner, title: "Requester" },
      { owner: peer, title: "Peer" },
    ]) {
      await f.admin.begin(async (tx) => {
        const memory = crypto.randomUUID();
        await tx`insert into public.memory_records(id,workspace_id,scope,owner_participant_id,anchor_id,kind,status,origin,current_version,title) values(${memory},${f.ws},'personal',${owner},${owner},'fact','active','direct',1,${title})`;
        await tx`insert into public.memory_versions(workspace_id,memory_id,scope,anchor_id,kind,version,from_status,action,status,title,author_participant_id,author_kind) values(${f.ws},${memory},'personal',${owner},'fact',1,null,'create','active',${title},${owner},'human')`;
      });
    }
    for (const entity of ["memory_records", "memory_versions"]) {
      expect([
        ...(await f.worker(
          "",
          (tx) =>
            tx`select row_json->>'title' as title from private.read_workspace_export_rows_in_tx(${id},1,${entity},null,100)`,
        )),
      ]).toEqual([{ title: "Requester" }]);
    }
    expect(
      first(
        await f.admin`select private.export_redact('{"token":"hidden","metadata":{"token":"hidden","visible":1}}') as filtered`,
      ).filtered,
    ).toEqual({ metadata: { visible: 1 } });
    const complete = (token: number | null) =>
      f.worker(
        "",
        (tx) =>
          tx`select * from private.complete_workspace_export_in_tx(${id},${token},22,${"a".repeat(64)},${"b".repeat(64)},0,false)`,
      );
    const fail = (token: number | null) =>
      f.worker(
        "",
        (tx) =>
          tx`select * from private.fail_workspace_export_in_tx(${id},${token},'internal_error')`,
      );
    const row = async () =>
      first(
        await f.admin`select * from public.workspace_exports where id=${id}`,
      );
    const before = await row();
    expect(first(await complete(null)).outcome).toBe("stale");
    expect(first(await fail(null)).outcome).toBe("stale");
    expect(await row()).toEqual(before);
    await f.admin`update public.workspace_exports set lease_expires_at=now()-interval '1 second' where id=${id}`;
    expect(first(await complete(1)).outcome).toBe("stale");
    expect(first(await fail(1)).outcome).toBe("stale");
    expect(first(await claim())).toEqual({
      outcome: "claimed",
      export_id: id,
      lease_token: 2,
      storage_object_key: f.ws + "/exports/" + id + "/2.zip",
    });
    expect(first(await complete(2))).toMatchObject({
      outcome: "ready",
      storage_object_key: f.ws + "/exports/" + id + "/2.zip",
    });
    const published = await row();
    for (const reply of [complete, fail]) {
      expect(first(await reply(2)).outcome).toBe("already_published");
      expect(first(await reply(1)).outcome).toBe("stale");
    }
    expect(await row()).toEqual(published);
    expect([
      ...(await f.admin`select event_type,count(*)::int as count from public.audit_events where workspace_id=${f.ws} and event_type in ('workspace.export_ready','workspace.export_failed') group by event_type`),
    ]).toEqual([{ event_type: "workspace.export_ready", count: 1 }]);
  }));

test("[control:b23-retention-purge-sql] a downgrade clamps settings and purges only eligible tombstones and AI usage", () =>
  fixture(async (f) => {
    await f.admin`update public.billing_subscriptions set plan='team',status='active' where workspace_id=${f.ws}`;
    const settings = await f.tenant(
      (tx) =>
        tx`select outcome from private.update_retention_settings_in_tx(1,1,365,2555)`,
    );
    expect(first(settings).outcome).toBe("updated");
    await f.admin`update public.billing_subscriptions set plan='personal' where workspace_id=${f.ws}`;
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select revoked_blob_retention_days,deleted_message_retention_days,ai_usage_retention_days,audit_retention_days from private.get_compliance_settings_in_tx()`,
        ),
      ),
    ).toEqual({
      revoked_blob_retention_days: 7,
      deleted_message_retention_days: 7,
      ai_usage_retention_days: 90,
      audit_retention_days: 365,
    });
    const old = await f.post(),
      recent = await f.post();
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.edit_message_in_tx(${f.conv},${old.id},'[{"type":"text","text":"edited"}]',false,'{}',0)`,
        ),
      ).outcome,
    ).toBe("ok");
    for (const m of [old, recent]) {
      expect(
        first(
          await f.tenant(
            (tx) =>
              tx`select outcome from private.delete_message_in_tx(${f.conv},${m.id})`,
          ),
        ).outcome,
      ).toBe("ok");
    }
    await f.admin`update public.messages set deleted_at=now()-interval '7 days' where id=${old.id}`;
    await f.admin`update public.messages set deleted_at=now()-interval '7 days'+interval '1 hour' where id=${recent.id}`;
    const audit =
      await f.admin`select id from public.audit_events where workspace_id=${f.ws} order by id`;
    const revisions = first(
      await f.admin`select count(*)::int as n from public.message_revisions where message_id=${old.id}`,
    ).n;
    expect(revisions).toBeGreaterThan(0);
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select * from private.purge_deleted_message_metadata_in_tx(${f.ws},10)`,
        ),
      ),
    ).toEqual({
      outcome: "purged",
      purged_messages: 1,
      purged_revisions: revisions,
    });
    expect([
      ...(await f.admin`select idempotency_key,sequence::text from public.messages where id=${old.id}`),
    ]).toEqual([
      { idempotency_key: "purged:" + old.id, sequence: old.sequence },
    ]);
    expect(
      await f.admin`select id from public.message_revisions where message_id=${old.id}`,
    ).toHaveLength(0);
    expect(
      first(
        await f.admin`select metadata_purged_at from public.messages where id=${recent.id}`,
      ).metadata_purged_at,
    ).toBeNull();
    await f.admin`insert into private.ai_usage_events(workspace_id,actor_participant_id,operation,prompt_id,prompt_version,prompt_sha256,provider,model,status,fallback_used,latency_ms,created_memory_ids,idempotency_key_sha256,payload_hash,created_at)
 select ${f.ws},${f.owner},'memory.extract_candidates','memory.extract_candidates',1,repeat('a',64),'test','test','ok',false,0,'{}'::uuid[],repeat(d::text,64),repeat('a',64),stamp from (values(1,now()-interval '91 days'),(2,now()-interval '89 days'),(3,date_trunc('month',now() at time zone 'UTC') at time zone 'UTC')) fixture(d,stamp)`;
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select * from private.purge_ai_usage_events_in_tx(${f.ws},100)`,
        ),
      ),
    ).toEqual({ outcome: "purged", purged_rows: 1 });
    expect([
      ...(await f.admin`select left(idempotency_key_sha256,1) as key from private.ai_usage_events where workspace_id=${f.ws} order by key`),
    ]).toEqual([{ key: "2" }, { key: "3" }]);
    const after =
      await f.admin`select id from public.audit_events where workspace_id=${f.ws} order by id`;
    expect(after).toEqual(expect.arrayContaining(audit));
  }));

async function storedBlob(f: Fixture, quarantine = false) {
  const source = await f.post(),
    id = crypto.randomUUID(),
    version = crypto.randomUUID();
  await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values(${id},${f.ws},${f.conv},${f.owner},'Document',1,${source.id})`;
  await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scan_verdict,scanned_at,idempotency_key,payload_hash)
 values(${version},${f.ws},${f.conv},${id},1,${f.owner},'proof.md','text/markdown','text/markdown',128,repeat('a',64),'artefacts',${[f.ws, id, version].join("/")},${quarantine ? "quarantined" : "clean"},${quarantine ? "blocked" : null},now(),${crypto.randomUUID()},repeat('b',64))`;
  return { id, version };
}

test("[control:b23-blob-purge-sql] the plan lock serializes claims and a later extension preserves the purge decision", () =>
  fixture(async (f) => {
    const clean = await storedBlob(f),
      quarantine = await storedBlob(f, true);
    await f.admin`update public.artefacts set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id in (${clean.id},${quarantine.id})`;
    const claim = (id: string) =>
      f.worker(
        "",
        (tx) =>
          tx`select outcome from private.claim_retained_blob_purge_in_tx(${id})`,
      );
    expect(first(await claim(quarantine.version)).outcome).toBe("not_due");
    const blocked = Promise.withResolvers<void>(),
      release = Promise.withResolvers<void>();
    const updating = f.tenant(async (tx) => {
      await tx`select * from private.update_retention_settings_in_tx(30,30,90,365)`;
      blocked.resolve();
      await release.promise;
    });
    await blocked.promise;
    const claiming = claim(clean.version);
    const deadline = performance.now() + 2000;
    try {
      let waiting = false;
      while (!waiting && performance.now() < deadline) {
        const result = first(
          await f.admin`select exists(select 1 from pg_locks where locktype='advisory' and classid=9170 and objid=hashtext(${f.ws})::oid and not granted) as waiting`,
        );
        waiting = result.waiting === true;
      }
      expect(waiting).toBe(true);
    } finally {
      release.resolve();
      await updating;
    }
    expect(first(await claiming).outcome).toBe("claimed");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.update_retention_settings_in_tx(90,30,90,365)`,
        ),
      ).outcome,
    ).toBe("updated");
    expect(first(await claim(clean.version)).outcome).toBe("claimed");
    const used = async () =>
      Number(
        first(
          await f.admin`select used_bytes from public.usage_storage where workspace_id=${f.ws}`,
        ).used_bytes,
      );
    await f.admin`update public.usage_storage set used_bytes=(select sum(size_bytes) from public.artefact_versions where workspace_id=${f.ws}) where workspace_id=${f.ws}`;
    const before = await used();
    expect(before).toBe(256);
    const mark = () =>
      f.worker(
        "",
        (tx) =>
          tx`select outcome from private.mark_retained_blob_purged_in_tx(${clean.version})`,
      );
    expect(first(await mark()).outcome).toBe("marked");
    expect(first(await mark()).outcome).toBe("already_deleted");
    expect(await used()).toBe(before - 128);
    expect(
      await f.admin`select id from public.audit_events where workspace_id=${f.ws} and event_type='artefact.retention_blob_purged'`,
    ).toHaveLength(1);
  }));

test("[control:b23-purged-reader-revoked] download, handoff, and memory readers preserve revocation after a clean blob purge", () =>
  fixture(async (f) => {
    const blob = await storedBlob(f);
    const recipient = await f.joinContact();
    const handoff = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; handoff_id: string }[]
          >`select outcome,handoff_id from private.create_handoff_in_tx(${f.conv},${recipient.participantId},null,'Title','Objective','Summary','Result','[]','[]','[]','[]',jsonb_build_array(jsonb_build_object('itemKind','artefact_version','sourceConversationId',${f.conv}::uuid,'artefactId',${blob.id}::uuid,'artefactVersionId',${blob.version}::uuid)),'handoff')`,
      ),
    );
    expect(handoff.outcome).toBe("ok");
    const memory = first(
      await f.tenant(
        (tx) =>
          tx`select outcome from private.create_memory_in_tx('personal',null,'fact','active','Source',null,null,'{}','{}',jsonb_build_array(jsonb_build_object('kind','artefact_version','artefactVersionId',${blob.version}::uuid)),null,'memory')`,
      ),
    );
    expect(memory.outcome).toBe("ok");
    const record = first(
      await f.admin<
        { id: string }[]
      >`select id from public.memory_records where workspace_id=${f.ws} and title='Source'`,
    );
    await f.admin`update public.artefacts set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id=${blob.id}`;
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_retained_blob_purge_in_tx(${blob.version})`,
        ),
      ).outcome,
    ).toBe("claimed");
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.mark_retained_blob_purged_in_tx(${blob.version})`,
        ),
      ).outcome,
    ).toBe("marked");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.resolve_artefact_download_in_tx(${blob.id},1,false)`,
        ),
      ).outcome,
    ).toBe("artefact_revoked");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select sources->0->>'reason' as reason from private.read_memory_version_sources_in_tx(${record.id},array[1])`,
        ),
      ).reason,
    ).toBe("revoked");
    const exp = first(
      await f.tenant(
        (tx) =>
          tx<
            { export_id: string }[]
          >`select export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'export')`,
      ),
    );
    await f.worker(
      "",
      async (tx) => {
        const lease = first(
          await tx<
            { lease_token: string }[]
          >`select lease_token from private.claim_handoff_export_in_tx(${exp.export_id},90)`,
        );
        expect(
          first(
            await tx`select items_json->0->>'reason' as reason from private.load_handoff_export_context_in_tx(${exp.export_id},${lease.lease_token})`,
          ).reason,
        ).toBe("revoked");
      },
      exp.export_id,
    );
  }));

test("blob retention uses the earliest revocation when parent and version are revoked at different times", () =>
  fixture(async (f) => {
    const parentFirst = await storedBlob(f);
    const versionFirst = await storedBlob(f);
    const youngBoth = await storedBlob(f);
    await f.admin`update public.artefacts set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id=${parentFirst.id}`;
    await f.admin`update public.artefact_versions set revoked_at=now()-interval '1 day',revoked_by_participant_id=${f.owner} where id=${parentFirst.version}`;
    await f.admin`update public.artefact_versions set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id=${versionFirst.version}`;
    await f.admin`update public.artefacts set revoked_at=now()-interval '1 day',revoked_by_participant_id=${f.owner} where id=${versionFirst.id}`;
    await f.admin`update public.artefacts set revoked_at=now()-interval '1 day',revoked_by_participant_id=${f.owner} where id=${youngBoth.id}`;
    await f.admin`update public.artefact_versions set revoked_at=now()-interval '1 day',revoked_by_participant_id=${f.owner} where id=${youngBoth.version}`;
    const due = await f.worker(
      "",
      (tx) =>
        tx<
          {
            work_kind: string;
            workspace_id: string;
            target_id: string | null;
          }[]
        >`select work_kind,workspace_id,target_id from private.list_due_retention_work_in_tx(500)`,
    );
    const dueIds = due
      .filter((row) => row.work_kind === "blob" && row.workspace_id === f.ws)
      .map((row) => row.target_id);
    expect(dueIds).toContain(parentFirst.version);
    expect(dueIds).toContain(versionFirst.version);
    expect(dueIds).not.toContain(youngBoth.version);
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_retained_blob_purge_in_tx(${parentFirst.version})`,
        ),
      ).outcome,
    ).toBe("claimed");
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_retained_blob_purge_in_tx(${versionFirst.version})`,
        ),
      ).outcome,
    ).toBe("claimed");
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_retained_blob_purge_in_tx(${youngBoth.version})`,
        ),
      ).outcome,
    ).toBe("not_due");
  }));

test("redacting a handoff fails pending and in-flight handoff exports and fences late completion", () =>
  fixture(async (f) => {
    const recipient = await f.joinContact();
    const handoff = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; handoff_id: string; origin_message_id: string }[]
          >`select outcome,handoff_id,origin_message_id from private.create_handoff_in_tx(${f.conv},${recipient.participantId},null,'Sensitive title','Sensitive objective','Summary','Result','[]','[]','[]','[]','[]','handoff-redact')`,
      ),
    );
    expect(handoff.outcome).toBe("ok");
    const liveHandoff = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; handoff_id: string; origin_message_id: string }[]
          >`select outcome,handoff_id,origin_message_id from private.create_handoff_in_tx(${f.conv},${recipient.participantId},null,'Live title','Live objective','Summary','Result','[]','[]','[]','[]','[]','handoff-live')`,
      ),
    );
    expect(liveHandoff.outcome).toBe("ok");
    const liveExport = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${liveHandoff.handoff_id},'live-pending')`,
      ),
    );
    expect(liveExport.outcome).toBe("ok");
    const inFlight = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'in-flight')`,
      ),
    );
    const pending = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'pending')`,
      ),
    );
    expect(inFlight.outcome).toBe("ok");
    expect(pending.outcome).toBe("ok");
    const claim = first(
      await f.worker(
        "",
        (tx) =>
          tx<
            { outcome: string; lease_token: string }[]
          >`select outcome,lease_token from private.claim_handoff_export_in_tx(${inFlight.export_id},90)`,
        inFlight.export_id,
      ),
    );
    expect(claim.outcome).toBe("claimed");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.redact_correlated_message_in_tx(${handoff.origin_message_id},'confidential')`,
        ),
      ).outcome,
    ).toBe("redacted");
    expect([
      ...(await f.admin`select status,error_reason,lease_token,artefact_id from public.handoff_exports where id in (${inFlight.export_id},${pending.export_id}) order by id`),
    ]).toEqual([
      {
        status: "failed",
        error_reason: "handoff_redacted",
        lease_token: null,
        artefact_id: null,
      },
      {
        status: "failed",
        error_reason: "handoff_redacted",
        lease_token: null,
        artefact_id: null,
      },
    ]);
    const completed = first(
      await f.worker(
        "",
        (tx) =>
          tx<
            { outcome: string; status: string; artefact_id: string | null }[]
          >`select outcome,status,artefact_id from private.complete_handoff_export_in_tx(${inFlight.export_id},${claim.lease_token},'ready',${crypto.randomUUID()},${crypto.randomUUID()},'Handoff export','handoff.zip',${"a".repeat(64)},${"b".repeat(64)},128,0,null,15,false,false,array[]::uuid[],array[]::uuid[])`,
        inFlight.export_id,
      ),
    );
    expect(completed).toEqual({
      outcome: "stale_lease",
      status: "failed",
      artefact_id: null,
    });
    const afterRedact = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'after-redact')`,
      ),
    );
    expect(afterRedact.outcome).toBe("ok");
    const workerRlsDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL });
    try {
      const listedIds: string[] = [];
      let afterId: HandoffExportId | undefined;
      const before = new Date(Date.now() + 60_000);
      for (;;) {
        const page = must(
          await listDueHandoffExportsForWorker(workerRlsDb, {
            before,
            ...(afterId === undefined ? {} : { afterId }),
            limit: 200,
          }),
        );
        for (const item of page) {
          if (item.workspaceId === f.ws) listedIds.push(item.handoffExportId);
        }
        const last = page.at(-1);
        if (page.length < 200 || last === undefined) break;
        afterId = last.handoffExportId;
      }
      expect(listedIds).toEqual([liveExport.export_id]);
    } finally {
      await workerRlsDb.close();
    }
    const directLeaseToken = crypto.randomUUID();
    const directExport = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${handoff.handoff_id},'after-redact-complete')`,
      ),
    );
    expect(directExport.outcome).toBe("ok");
    await f.admin`update public.handoff_exports set status='exporting',attempt=1,lease_token=${directLeaseToken},lease_expires_at=now()+interval '5 minutes' where id=${directExport.export_id}`;
    const directCompleted = first(
      await f.worker(
        "",
        (tx) =>
          tx<
            { outcome: string; status: string; artefact_id: string | null }[]
          >`select outcome,status,artefact_id from private.complete_handoff_export_in_tx(${directExport.export_id},${directLeaseToken},'ready',${crypto.randomUUID()},${crypto.randomUUID()},'Handoff export','handoff.zip',${"a".repeat(64)},${"b".repeat(64)},128,0,null,15,false,false,array[]::uuid[],array[]::uuid[])`,
        directExport.export_id,
      ),
    );
    expect(directCompleted).toEqual({
      outcome: "committed",
      status: "failed",
      artefact_id: null,
    });
    expect(
      first(
        await f.admin`select status,error_reason,lease_token from public.handoff_exports where id=${directExport.export_id}`,
      ),
    ).toEqual({
      status: "failed",
      error_reason: "handoff_redacted",
      lease_token: null,
    });
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_handoff_export_in_tx(${afterRedact.export_id},90)`,
          afterRedact.export_id,
        ),
      ).outcome,
    ).toBe("already_terminal");
    expect(
      first(
        await f.admin`select status,error_reason from public.handoff_exports where id=${afterRedact.export_id}`,
      ),
    ).toEqual({ status: "failed", error_reason: "handoff_redacted" });
    expect(
      await f.admin`select id from public.artefacts where workspace_id=${f.ws}`,
    ).toHaveLength(0);
  }));

test("[control:redact-export-name] a redacted handoff leaves no part of its title in the names of its ZIP files", () =>
  fixture(async (f) => {
    const recipient = await f.joinContact();
    const handOver = async (title: string) =>
      first(
        await f.tenant(
          (tx) =>
            tx<
              { handoff_id: string; origin_message_id: string }[]
            >`select handoff_id,origin_message_id from private.create_handoff_in_tx(${f.conv},${recipient.participantId},null,${title},'Objective','Summary','Result','[]','[]','[]','[]','[]',${crypto.randomUUID()})`,
        ),
      );
    const zipOf = async (
      { handoff_id }: { handoff_id: string },
      title: string,
    ) => {
      const { export_id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.request_handoff_export_in_tx(${handoff_id},${crypto.randomUUID()})`,
        ),
      );
      const claim = first(
        await f.worker(
          "",
          (tx) =>
            tx<
              { lease_token: string }[]
            >`select lease_token from private.claim_handoff_export_in_tx(${export_id},90)`,
          export_id,
        ),
      );
      const done = first(
        await f.worker(
          "",
          (tx) =>
            tx<
              { status: string; artefact_id: string }[]
            >`select status,artefact_id from private.complete_handoff_export_in_tx(${export_id},${claim.lease_token},'ready',${crypto.randomUUID()},${crypto.randomUUID()},${`Handoff export: ${title}`},'handoff.zip',${"a".repeat(64)},${"b".repeat(64)},128,0,null,15,false,false,array[]::uuid[],array[]::uuid[])`,
          export_id,
        ),
      );
      expect(done.status).toBe("ready");
      return done.artefact_id;
    };
    const secret = await handOver("Tom Reed is ill");
    const other = await handOver("The new offer");
    const [ready, revoked, stays] = [
      await zipOf(secret, "Tom Reed is ill"),
      await zipOf(secret, "Tom Reed is ill"),
      await zipOf(other, "The new offer"),
    ];
    await f.admin`update public.artefacts set revoked_at=now(),revoked_by_participant_id=${f.owner} where id=${revoked}`;

    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.redact_correlated_message_in_tx(${secret.origin_message_id},'personal_data')`,
        ),
      ).outcome,
    ).toBe("redacted");

    const expectNames = async () => {
      const names = await f.admin<{ id: string; title: string }[]>`
        select id,title from public.artefacts where workspace_id=${f.ws}`;
      expect(new Map(names.map(({ id, title }) => [id, title]))).toEqual(
        new Map([
          [ready, "Handoff export"],
          [revoked, "Handoff export"],
          [stays, "Handoff export: The new offer"],
        ]),
      );
    };
    await expectNames();
    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = replica`;
      await tx`update public.artefacts set title='Handoff export: Tom Reed is ill' where id in (${ready},${revoked})`;
    });
    await f.admin.unsafe(await readPartOfMigration("olderRows"));
    await expectNames();
    expect(
      f.admin`update public.artefacts set title='Other' where id=${stays}`.then(
        () => "changed",
        () => "refused",
      ),
    ).resolves.toBe("refused");
  }));

test("retention listing uses dedicated retention indexes without per-row effective_retention calls and honors plan bounds", () =>
  fixture(async (f) => {
    const indexes = await f.admin<{ indexname: string }[]>`
      select indexname
        from pg_indexes
       where (schemaname = 'private' and tablename = 'ai_usage_events' and indexname = 'ai_usage_events_retention_created_idx')
          or (schemaname = 'public' and tablename = 'messages' and indexname = 'messages_retention_deleted_at_idx')
          or (schemaname = 'public' and tablename = 'artefact_versions' and indexname in ('artefact_versions_purge_claimed_idx', 'artefact_versions_revoked_clean_idx'))
          or (schemaname = 'public' and tablename = 'artefacts' and indexname = 'artefacts_revoked_at_idx')
       order by indexname
    `;
    expect(indexes.map((row) => row.indexname)).toEqual([
      "ai_usage_events_retention_created_idx",
      "artefact_versions_purge_claimed_idx",
      "artefact_versions_revoked_clean_idx",
      "artefacts_revoked_at_idx",
      "messages_retention_deleted_at_idx",
    ]);
    const def = first(
      await f.admin<
        { def: string }[]
      >`select pg_get_functiondef('private.list_due_retention_work_in_tx(integer)'::regprocedure) as def`,
    ).def;
    expect(def).not.toContain("effective_retention(");
    await f.admin`update public.billing_subscriptions set plan='team',status='active' where workspace_id=${f.ws}`;
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.update_retention_settings_in_tx(1,1,30,365)`,
        ),
      ).outcome,
    ).toBe("updated");
    const blob = await storedBlob(f);
    await f.admin`update public.artefact_versions set revoked_at=now()-interval '2 days',revoked_by_participant_id=${f.owner} where id=${blob.version}`;
    const msg = await f.post();
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.delete_message_in_tx(${f.conv},${msg.id})`,
        ),
      ).outcome,
    ).toBe("ok");
    await f.admin`update public.messages set deleted_at=now()-interval '2 days' where id=${msg.id}`;
    await f.admin`insert into private.ai_usage_events(workspace_id,actor_participant_id,operation,prompt_id,prompt_version,prompt_sha256,provider,model,status,fallback_used,latency_ms,created_memory_ids,idempotency_key_sha256,payload_hash,created_at)
      values(${f.ws},${f.owner},'memory.extract_candidates','memory.extract_candidates',1,repeat('a',64),'test','test','ok',false,0,'{}'::uuid[],repeat('9',64),repeat('a',64),least(now()-interval '32 days', date_trunc('month', now() at time zone 'UTC') at time zone 'UTC' - interval '1 day'))`;
    const started = performance.now();
    const due = await f.worker(
      "",
      (tx) =>
        tx<
          {
            work_kind: string;
            workspace_id: string;
            target_id: string | null;
          }[]
        >`select work_kind,workspace_id,target_id from private.list_due_retention_work_in_tx(500)`,
    );
    expect(performance.now() - started).toBeLessThan(250);
    const mine = due.filter((row) => row.workspace_id === f.ws);
    expect(mine).toEqual(
      expect.arrayContaining([
        { work_kind: "blob", workspace_id: f.ws, target_id: blob.version },
        { work_kind: "messages", workspace_id: f.ws, target_id: null },
        { work_kind: "ai_usage", workspace_id: f.ws, target_id: null },
      ]),
    );
    await f.admin`update public.billing_subscriptions set plan='personal' where workspace_id=${f.ws}`;
    const afterDowngrade = await f.worker(
      "",
      (tx) =>
        tx<
          {
            work_kind: string;
            workspace_id: string;
            target_id: string | null;
          }[]
        >`select work_kind,workspace_id,target_id from private.list_due_retention_work_in_tx(500)`,
    );
    const mineAfterDowngrade = afterDowngrade.filter(
      (row) => row.workspace_id === f.ws,
    );
    expect(mineAfterDowngrade).toEqual([
      { work_kind: "ai_usage", workspace_id: f.ws, target_id: null },
    ]);
  }));

test("workspace export download rejects another owner of the same workspace without recording a download audit", () =>
  fixture(async (f) => {
    const otherOwnerId = crypto.randomUUID();
    const otherOwnerUserId = crypto.randomUUID();
    await f.admin`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values(${otherOwnerId},${f.ws},'human','owner',${otherOwnerUserId},'Second Owner')`;
    const created = first(
      await f.tenant(
        (tx) =>
          tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.create_workspace_export_in_tx('requester-only-download')`,
      ),
    );
    expect(created.outcome).toBe("created");
    const id = created.export_id;
    await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.claim_workspace_export_in_tx(120)`,
        ),
      ).outcome,
    ).toBe("claimed");
    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.complete_workspace_export_in_tx(${id},1,22,${"a".repeat(64)},${"b".repeat(64)},0,false)`,
        ),
      ).outcome,
    ).toBe("ready");
    const otherOwnerPrincipal = must(
      await authenticateHumanJwt(
        createTestHumanJwtVerifier(),
        createPgCredentialLookupStore(f.db),
        signHumanTestJwt(otherOwnerUserId, 3600),
        f.ws,
      ),
    );
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx<
              { outcome: string }[]
            >`select outcome from private.list_workspace_exports_in_tx(${id},1)`,
          otherOwnerPrincipal,
        ),
      ).outcome,
    ).toBe("ok");
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx<
              { outcome: string; storage_object_key: string | null }[]
            >`select outcome,storage_object_key from private.resolve_workspace_export_download_in_tx(${id})`,
          otherOwnerPrincipal,
        ),
      ),
    ).toEqual({ outcome: "forbidden", storage_object_key: null });
    expect(
      await f.admin`select id from public.audit_events where workspace_id=${f.ws} and event_type='workspace.export_downloaded' and entity_id=${id}`,
    ).toHaveLength(0);
    expect(
      first(
        await f.tenant(
          (tx) =>
            tx`select outcome from private.resolve_workspace_export_download_in_tx(${id})`,
        ),
      ).outcome,
    ).toBe("ready");
    expect(
      await f.admin`select id from public.audit_events where workspace_id=${f.ws} and event_type='workspace.export_downloaded' and entity_id=${id}`,
    ).toHaveLength(1);
  }));
