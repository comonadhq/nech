import { test, expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT, readLocalSupabaseStorageEnv } from "./test-env";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  createSupabaseArtefactObjectStore,
  resolveSupabaseStorageConfigFromEnv,
} from "@nech/runtime";
import { randomUUID } from "node:crypto";
import {
  parseArtefactId,
  parseHandoffId,
  parseRequestId,
  parseKnowledgeRequestId,
  type MessageId,
  type ParticipantPrincipal,
  type ParticipantId,
} from "@nech/auth";
import {
  EMPTY_REALTIME_OBJECT_IDS,
  verifyRealtimeAccess,
  getHandoff,
  blockContactInTx,
  unblockContactInTx,
  revokeContactInTx,
  getKnowledgeRequest,
  listKnowledgeRequests,
  listConversationMessages,
  pollInbox,
  searchMessages,
} from "@nech/db";
import { first, fixture, must, type Fixture } from "./b17-schema-counts.test";

async function evidence(
  f: Fixture,
  source: MessageId,
  channel = f.conv,
  quarantine = false,
) {
  const id = must(parseArtefactId(randomUUID()));
  await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values (${id},${f.ws},${channel},${f.owner},'Evidence',1,${source})`;
  async function version(number: number) {
    const versionId = randomUUID();
    await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scan_verdict,scanned_at,idempotency_key,payload_hash)
 values (${versionId},${f.ws},${channel},${id},${number},${f.owner},'proof.md','text/markdown','text/markdown',128,repeat('a',64),'artefacts',${[f.ws, id, versionId].join("/")},${quarantine ? "quarantined" : "clean"},${quarantine ? "blocked" : null},now(),${randomUUID()},repeat('b',64))`;
    return versionId;
  }
  const versionId = await version(1);
  return {
    id,
    versionId,
    version,
    item: {
      itemKind: "artefact_version",
      sourceConversationId: channel,
      artefactId: id,
      artefactVersionId: versionId,
    },
  };
}
function message(f: Fixture, id: MessageId) {
  return { itemKind: "message", sourceConversationId: f.conv, messageId: id };
}
async function handoff(
  f: Fixture,
  recipient: ParticipantId,
  items: readonly unknown[],
) {
  const row = await f.tenant(async (tx) =>
    first(
      await tx<
        { outcome: string; handoff_id: string }[]
      >`select outcome,handoff_id from private.create_handoff_in_tx(${f.conv},${recipient},null,'Title','Plan','Summary','Result','[]','[]','[]','[]',${JSON.stringify(items)}::text::jsonb,${randomUUID()})`,
    ),
  );
  expect(row.outcome).toBe("ok");
  return must(parseHandoffId(row.handoff_id));
}
function download(f: Fixture, actor: ParticipantPrincipal, id: string) {
  return f.tenant(
    async (tx) =>
      first(
        await tx`select outcome from private.resolve_artefact_download_in_tx(${id},1,false)`,
      ).outcome,
    actor,
  );
}
test("[control:b17-linked-scope] requests, responses, transitions, handoffs, items and downloads require a visible origin", () =>
  fixture(async (f) => {
    const party = await f.joinContact({ historyMode: "authorised" });
    async function bundle() {
      const root = await f.post();
      const art = await evidence(f, root.id);
      const request = await f.tenant(async (tx) =>
        first(
          await tx<
            { request_id: string; outcome: string }[]
          >`select outcome,request_id from private.create_request_in_tx(${f.conv},${party.participantId},'Review','Read','{}',false,3600,${root.id},null,${randomUUID()})`,
        ),
      );
      expect(request.outcome).toBe("ok");
      const id = must(parseRequestId(request.request_id));
      for (const action of ["accept", "respond"]) {
        const result = await f.tenant(
          async (tx) =>
            first(
              await tx`select outcome from private.transition_request_in_tx(${id},${action},${randomUUID()},null,${action === "respond" ? "Done" : null},null,null)`,
            ),
          party.principal,
        );
        expect(result.outcome).toBe("ok");
      }
      const h = await handoff(f, party.participantId, [
        message(f, root.id),
        art.item,
      ]);
      return { id, h, art };
    }
    const before = await bundle(),
      c = await f.joinContact(),
      after = await bundle();
    const objects = {
      ...EMPTY_REALTIME_OBJECT_IDS,
      requestIds: [before.id, after.id],
      handoffIds: [before.h, after.h],
      artefactIds: [before.art.id, after.art.id],
    };
    const visible = must(
      await verifyRealtimeAccess(f.db, c.principal, [f.conv], objects),
    ).visible;
    expect(visible).toEqual({
      ...EMPTY_REALTIME_OBJECT_IDS,
      requestIds: [after.id],
      handoffIds: [after.h],
      artefactIds: [after.art.id],
    });
    for (const { id, h, art } of [before, after]) {
      const counts = await f.tenant(
        async (tx) =>
          first(
            await tx`select
 (select count(*)::int from public.request_responses where request_id=${id}) as responses,
 (select count(*)::int from public.request_transitions where request_id=${id}) as transitions,
 (select count(*)::int from public.handoff_items where handoff_id=${h}) as items,
 (select count(*)::int from public.handoff_transitions where handoff_id=${h}) as changes,
 (select count(*)::int from public.artefact_versions where artefact_id=${art.id}) as versions`,
          ),
        c.principal,
      );
      expect(counts).toEqual(
        id === before.id
          ? { responses: 0, transitions: 0, items: 0, changes: 0, versions: 0 }
          : { responses: 1, transitions: 3, items: 2, changes: 1, versions: 1 },
      );
      expect(await download(f, c.principal, art.id)).toBe(
        id === before.id ? "artefact_unavailable" : "ok",
      );
    }
    const refused = await f.tenant(
      async (tx) =>
        first(
          await tx`select
 (select outcome from private.transition_request_in_tx(${before.id},'accept',${randomUUID()},null,null,null,null)) as request,
 (select outcome from private.transition_handoff_in_tx(${before.h},'accept',null,null,${randomUUID()})) as handoff,
 (select outcome from private.request_handoff_export_in_tx(${before.h},${randomUUID()})) as export`,
        ),
      c.principal,
    );
    expect(refused).toEqual({
      request: "request_unavailable",
      handoff: "handoff_unavailable",
      export: "handoff_unavailable",
    });
  }));

test("[control:b17-artefact-refs] the projection follows live attachments through replay, edit, handoff, rollback, delete and reattach", () =>
  fixture(async (f) => {
    const art = await evidence(f, (await f.post()).id);
    const second = await art.version(2);
    const c = await f.joinContact();
    async function projection(ids: readonly MessageId[]) {
      const actual =
        await f.admin`select message_id from private.message_artefact_refs where workspace_id=${f.ws} and artefact_id=${art.id} order by message_id`;
      const blocks =
        await f.admin`select distinct m.id as message_id from public.messages m cross join lateral jsonb_array_elements(m.blocks) b where m.workspace_id=${f.ws} and m.deleted_at is null and b->>'type'='artefact_ref' and b->>'artefactId'=${art.id} order by m.id`;
      expect([...actual]).toEqual([...blocks]);
      expect(actual.map((r) => r.message_id)).toEqual([...ids].sort());
      expect(await download(f, c.principal, art.id)).toBe(
        ids.length === 0 ? "artefact_unavailable" : "ok",
      );
    }
    await projection([]);
    const key = randomUUID();
    const attach = () =>
      f.post(null, f.conv, [art.versionId, second], f.human, key);
    const post = await attach();
    expect((await attach()).id).toBe(post.id);
    await projection([post.id]);
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.edit_message_in_tx(${f.conv},${post.id},'[{"type":"text","text":"updated"}]',false,null,0)`,
          ).outcome,
      ),
    ).toBe("ok");
    await handoff(f, c.participantId, [art.item]);
    await projection([post.id]);
    await expect(
      f.tenant(async (tx) => {
        expect(
          first(
            await tx`select outcome from private.delete_message_in_tx(${f.conv},${post.id})`,
          ).outcome,
        ).toBe("ok");
        throw new Error("rollback delete");
      }),
    ).rejects.toThrow("rollback delete");
    await projection([post.id]);
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome from private.delete_message_in_tx(${f.conv},${post.id})`,
          ).outcome,
      ),
    ).toBe("ok");
    await projection([]);
    const next = await f.post(null, f.conv, [second]);
    await projection([next.id]);
    const migration = readFileSync(
      join(
        REPO_ROOT,
        "packages/supabase/supabase/migrations/20261216000100_b17_external_agent_connect.sql",
      ),
      "utf8",
    );
    const backfill = migration.match(
      /^insert into private\.message_artefact_refs [^;]+;/m,
    )?.[0];
    if (!backfill) throw new Error("missing attachment backfill");
    await f.admin.begin(async (tx) => {
      await tx`delete from private.message_artefact_refs where workspace_id=${f.ws} and message_id=${next.id}`;
      expect(
        await tx`select message_id from private.message_artefact_refs where workspace_id=${f.ws}`,
      ).toHaveLength(0);
      await tx.unsafe(backfill);
      await tx.unsafe(backfill);
      expect([
        ...(await tx`select message_id from private.message_artefact_refs where workspace_id=${f.ws}`),
      ]).toEqual([{ message_id: next.id }]);
    });
    await projection([next.id]);
  }));

test("[control:b17-export-visibility] contact detail and export apply access loss before deletion, revocation or quarantine", () =>
  fixture(async (f) => {
    const old = await f.post(),
      hidden = await evidence(f, old.id);
    const c = await f.joinContact();
    const visible = await f.post(),
      deleted = await f.post();
    const revoked = await evidence(f, visible.id),
      blocked = await evidence(f, visible.id, f.conv, true);
    const id = await handoff(f, c.participantId, [
      message(f, old.id),
      hidden.item,
      message(f, visible.id),
      message(f, deleted.id),
      revoked.item,
    ]);
    await f.admin`insert into public.handoff_items(workspace_id,conversation_id,handoff_id,position,item_kind,source_conversation_id,artefact_id,artefact_version_id)
 values (${f.ws},${f.conv},${id},6,'artefact_version',${f.conv},${blocked.id},${blocked.versionId})`;
    for (const m of [old, deleted]) {
      expect(
        await f.tenant(
          async (tx) =>
            first(
              await tx`select outcome from private.delete_message_in_tx(${f.conv},${m.id})`,
            ).outcome,
        ),
      ).toBe("ok");
    }
    await f.admin`update public.artefacts set revoked_at=now(),revoked_by_participant_id=${f.owner} where id in (${revoked.id},${hidden.id})`;
    const expected = [
      "access_lost",
      "access_lost",
      "visible",
      "deleted",
      "revoked",
      "quarantined",
    ] as const;
    const detail = must(await getHandoff(f.db, c.principal, id));
    expect(
      detail.items.map((item) => (item.redacted ? item.reason : "visible")),
    ).toEqual([...expected]);
    const exported = await f.tenant(
      async (tx) =>
        first(
          await tx<
            { outcome: string; export_id: string }[]
          >`select outcome,export_id from private.request_handoff_export_in_tx(${id},${randomUUID()})`,
        ),
      c.principal,
    );
    expect(exported.outcome).toBe("ok");
    const result = await f.worker(
      "",
      async (tx) => {
        const lease = first(
          await tx<
            { outcome: string; lease_token: string }[]
          >`select outcome,lease_token from private.claim_handoff_export_in_tx(${exported.export_id},90)`,
        );
        expect(lease.outcome).toBe("claimed");
        return first(
          await tx`select outcome,items_json,(select jsonb_agg(coalesce(item->>'reason','visible') order by n) from jsonb_array_elements(items_json) with ordinality as elements(item,n)) as reasons from private.load_handoff_export_context_in_tx(${exported.export_id},${lease.lease_token})`,
        );
      },
      exported.export_id,
    );
    expect(result.outcome).toBe("ok");
    expect(result.reasons).toEqual(expected);
    expect(JSON.stringify(result.items_json)).not.toContain(old.id);
    expect(JSON.stringify(result.items_json)).not.toContain(hidden.id);
  }));

test("[control:b17-knowledge-grant] contacts ask, answer and cancel inside their window and cannot cite another channel", () =>
  fixture(async (f) => {
    const ask = async (
      actor: ParticipantPrincipal,
      recipient: ParticipantId,
    ) => {
      const row = await f.tenant(
        async (tx) =>
          first(
            await tx<
              { outcome: string; knowledge_request_id: string }[]
            >`select outcome,knowledge_request_id from private.ask_knowledge_in_tx(${f.conv},${recipient},'Question','Purpose','{}'::text[],true,true,'none',3600,${randomUUID()})`,
          ),
        actor,
      );
      expect(row.outcome).toBe("ok");
      return must(parseKnowledgeRequestId(row.knowledge_request_id));
    };
    const answer = (
      actor: ParticipantPrincipal,
      id: string,
      sources: readonly unknown[],
    ) =>
      f.tenant(
        async (tx) =>
          first(
            await tx`select outcome,invalid_source_index from private.answer_knowledge_request_in_tx(${id},'answered','Answer',null,${JSON.stringify(sources)}::text::jsonb,'{}'::text[],null,${randomUUID()})`,
          ),
        actor,
      );
    const reader = await f.joinContact({ historyMode: "authorised" });
    const hidden = await ask(f.human, reader.participantId);
    const old = await f.post(),
      hiddenArt = await evidence(f, old.id);
    const c = await f.joinContact(),
      denied = await f.joinContact({ scopes: ["messages:read"] });
    const other = await f.channel();
    await f.tenant(
      async (tx) =>
        await tx`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${f.ws},${other},${c.participantId},'guest')`,
    );
    const fresh = await f.post(),
      local = await evidence(f, fresh.id);
    const outside = await f.post(null, other),
      foreign = await evidence(f, outside.id, other);
    expect(await download(f, c.principal, foreign.id)).toBe("ok");
    const id = await ask(f.human, c.participantId);
    const list = must(
      await listKnowledgeRequests(f.db, c.principal, {
        role: "any",
        limit: 20,
      }),
    );
    expect(list.requests.map((r) => r.id)).toEqual([id]);
    expect(await getKnowledgeRequest(f.db, c.principal, hidden)).toMatchObject({
      ok: false,
      error: { _tag: "KnowledgeRequestUnavailable" },
    });
    expect(
      await listKnowledgeRequests(f.db, denied.principal, {
        role: "any",
        limit: 20,
      }),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
    for (const principal of [c.principal, denied.principal]) {
      const verified = must(
        await verifyRealtimeAccess(f.db, principal, [f.conv], {
          ...EMPTY_REALTIME_OBJECT_IDS,
          knowledgeRequestIds: [hidden, id],
        }),
      );
      expect(verified.visible.knowledgeRequestIds).toEqual(
        principal === c.principal ? [id] : [],
      );
      expect(verified.canReadKnowledge).toBe(principal === c.principal);
      expect(verified.canReadMemory).toBe(false);
    }
    const citation = (artefactVersionId: string) => ({
      kind: "artefact_version",
      artefactVersionId,
    });
    const record = async () =>
      first(
        await f.admin`select (select count(*) from public.messages where workspace_id=${f.ws}) as messages,(select count(*) from public.knowledge_responses where workspace_id=${f.ws}) as responses,(select count(*) from public.outbox_events where workspace_id=${f.ws}) as events,(select to_jsonb(k) from public.knowledge_requests k where id=${id}) as request`,
      );
    const before = await record();
    for (const source of [
      citation(hiddenArt.versionId),
      citation(foreign.versionId),
      { kind: "message", messageId: old.id },
      { kind: "message", messageId: outside.id },
    ]) {
      expect(await answer(c.principal, id, [source])).toEqual({
        outcome: "invalid_source",
        invalid_source_index: 0,
      });
      expect(await record()).toEqual(before);
    }
    expect(
      (
        await answer(c.principal, id, [
          citation(local.versionId),
          { kind: "message", messageId: fresh.id },
        ])
      ).outcome,
    ).toBe("ok");
    expect(
      must(await getKnowledgeRequest(f.db, c.principal, id)).response?.sources,
    ).toEqual([]);
    expect(
      must(await getKnowledgeRequest(f.db, f.human, id)).response?.sources,
    ).toHaveLength(2);
    const theirs = await ask(c.principal, f.owner);
    expect(
      (await answer(f.human, theirs, [citation(foreign.versionId)])).outcome,
    ).toBe("ok");
    const cancel = await ask(c.principal, f.owner);
    expect(
      await f.tenant(
        async (tx) =>
          first(
            await tx`select outcome,status from private.cancel_knowledge_request_in_tx(${cancel})`,
          ),
        c.principal,
      ),
    ).toEqual({ outcome: "ok", status: "cancelled" });
    expect(
      await f.tenant(
        async (tx) => await tx`select id from public.knowledge_requests`,
        denied.principal,
      ),
    ).toHaveLength(0);
  }));

test.each(["request", "knowledge"])(
  "deleted roots keep %s changes inside the original window",
  (kind) =>
    fixture(async (f) => {
      const party = await f.joinContact({ historyMode: "authorised" });
      const root = await f.post();
      const request = kind === "request";
      async function create() {
        const row = await f.tenant(async (tx) =>
          first(
            request
              ? await tx`select outcome,request_id as id from private.create_request_in_tx(${f.conv},${party.participantId},'Windowcheck','Read','{}',false,3600,${root.id},null,${randomUUID()})`
              : await tx`select outcome,knowledge_request_id as id from private.ask_knowledge_in_tx(${f.conv},${party.participantId},'Question','Purpose','{}'::text[],true,true,'none',3600,${randomUUID()})`,
          ),
        );
        expect(row.outcome).toBe("ok");
        return row.id;
      }
      const id = await create(),
        second = await create();
      if (!request) {
        const origins =
          await f.admin`update public.messages set thread_root_message_id=${root.id} where workspace_id=${f.ws} and kind='knowledge_request' returning id`;
        expect(origins).toHaveLength(2);
      }
      const restricted = await f.joinContact();
      const reader = await f.joinContact({ historyMode: "authorised" });
      expect(
        first(
          await f.tenant(
            async (tx) =>
              await tx`select outcome from private.delete_message_in_tx(${f.conv},${root.id})`,
          ),
        ).outcome,
      ).toBe("ok");
      if (request) {
        for (const action of ["accept", "cancel"]) {
          expect(
            first(
              await f.tenant(
                async (tx) =>
                  await tx`select outcome from private.transition_request_in_tx(${id},${action},${randomUUID()},null,null,null,null)`,
                action === "accept" ? party.principal : f.human,
              ),
            ).outcome,
          ).toBe("ok");
        }
        expect(
          first(
            await f.tenant(
              async (tx) =>
                await tx`select outcome from private.admin_cancel_request_in_tx(${second},'Closed',${randomUUID()})`,
            ),
          ).outcome,
        ).toBe("ok");
      } else {
        expect(
          first(
            await f.tenant(
              async (tx) =>
                await tx`select outcome from private.answer_knowledge_request_in_tx(${id},'answered','Answer',null,'[]','{}',null,${randomUUID()})`,
              party.principal,
            ),
          ).outcome,
        ).toBe("ok");
        expect(
          first(
            await f.tenant(
              async (tx) =>
                await tx`select outcome from private.cancel_knowledge_request_in_tx(${second})`,
            ),
          ).outcome,
        ).toBe("ok");
      }
      const changes =
        await f.admin`select id from public.messages where workspace_id=${f.ws} and thread_root_message_id is null and deleted_at is null order by sequence`;
      expect(changes).toHaveLength(request ? 3 : 2);
      const ids = changes.map((change) => change.id).sort();
      async function read(actor: ParticipantPrincipal) {
        const feed = must(
          await listConversationMessages(f.db, actor, {
            conversationId: f.conv,
            limit: 20,
          }),
        );
        const inbox = must(
          await pollInbox(f.db, actor, {
            afterCursor: 0n,
            limit: 20,
            unreadOnly: true,
          }),
        );
        const search = must(
          await searchMessages(f.db, actor, {
            query: request ? "Windowcheck" : "knowledge",
            conversationId: f.conv,
            limit: 20,
          }),
        );
        return {
          feed: feed.messages
            .filter((m) => ids.includes(m.id))
            .map((m) => m.id)
            .sort(),
          inbox: inbox.items.map((i) => i.message.id).sort(),
          search: search.hits
            .filter((hit) => ids.includes(hit.messageId))
            .map((hit) => hit.messageId)
            .sort(),
        };
      }
      expect(await read(reader.principal)).toEqual({
        feed: ids,
        inbox: ids,
        search: ids,
      });
      expect(await read(restricted.principal)).toEqual({
        feed: [],
        inbox: [],
        search: [],
      });
    }),
);

test("only the uploader can read a clean unanchored upload before attaching it", () =>
  fixture(async (f) => {
    const uploader = await f.joinContact(),
      peer = await f.joinContact();
    const storage = readLocalSupabaseStorageEnv();
    const store = createSupabaseArtefactObjectStore(
      must(
        resolveSupabaseStorageConfigFromEnv({
          SUPABASE_URL: storage.url,
          SUPABASE_SERVICE_ROLE_KEY: storage.serviceRoleKey,
          NODE_ENV: "test",
        }),
      ),
    );
    const runtime = createProcessRuntime(
      createRlsProcessLayer(f.db, { artefactObjectStore: store }),
    );
    try {
      const bytes = Buffer.from("private draft");
      const input = {
        conversationId: f.conv,
        title: "Draft",
        filename: "draft.txt",
        mimeType: "text/plain",
        idempotencyKey: randomUUID(),
      };
      const published = must(
        await runtime.runUploadArtefact(uploader.principal, input, bytes),
      );
      const artefactId = published.artefact.id,
        versionId = published.version.id;
      expect(published).toMatchObject({
        artefact: {
          createdByParticipantId: uploader.participantId,
          sourceMessageId: null,
          requestId: null,
        },
        version: { scanStatus: "pending" },
        replayed: false,
      });
      const location = await f.worker("", async (tx) => {
        await tx`select set_config('nech.artefact_version_id',${versionId},true)`;
        const claim = first(
          await tx<
            {
              outcome: string;
              scan_lease_token: string;
              storage_bucket: string;
              storage_object_key: string;
            }[]
          >`select * from private.claim_artefact_scan_in_tx(${versionId},90)`,
        );
        expect(claim.outcome).toBe("claimed");
        expect(
          first(
            await tx`select outcome from private.complete_artefact_scan_in_tx(${versionId},${claim.scan_lease_token},'clean','local','clean',15)`,
          ).outcome,
        ).toBe("committed");
        return claim;
      });
      try {
        async function access(actor: ParticipantPrincipal, visible: boolean) {
          const list = must(
            await runtime.runListArtefacts(actor, { conversationId: f.conv }),
          );
          expect(list.artefacts.map((item) => item.id)).toEqual(
            visible ? [artefactId] : [],
          );
          const detail = await runtime.runGetArtefact(actor, { artefactId });
          const file = await runtime.runDownloadArtefact(actor, { artefactId });
          if (visible) {
            expect(must(detail).artefact.id).toBe(artefactId);
            expect(must(file).body).toEqual(new Uint8Array(bytes));
          } else {
            for (const result of [detail, file])
              expect(result).toMatchObject({
                ok: false,
                error: { _tag: "ArtefactUnavailable" },
              });
          }
        }
        await access(peer.principal, false);
        await access(uploader.principal, true);
        expect(
          must(
            await runtime.runUploadArtefact(uploader.principal, input, bytes),
          ).replayed,
        ).toBe(true);
        async function denied() {
          const rows = await f.tenant(
            async (tx) =>
              await tx`select id from public.artefacts where id=${artefactId}`,
            uploader.principal,
          );
          expect(rows).toHaveLength(0);
          expect(
            await runtime.runDownloadArtefact(uploader.principal, {
              artefactId,
            }),
          ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
        }
        expect(
          must(await f.run((tx) => blockContactInTx(tx, uploader.id, null))),
        ).toBe("blocked");
        await denied();
        expect(
          must(await f.run((tx) => unblockContactInTx(tx, uploader.id))),
        ).toBe("unblocked");
        await f.post(null, f.conv, [versionId], uploader.principal);
        await access(peer.principal, true);
        await f.admin`update public.conversation_members set revoked_at=now(),removal_reason='admin_removed' where workspace_id=${f.ws} and participant_id=${uploader.participantId}`;
        await access(uploader.principal, false);
        expect(
          must(await f.run((tx) => revokeContactInTx(tx, uploader.id, null))),
        ).toBe("revoked");
        await denied();
      } finally {
        must(
          await store.deleteObject(
            location.storage_bucket,
            location.storage_object_key,
          ),
        );
      }
    } finally {
      await runtime.dispose();
    }
  }));
