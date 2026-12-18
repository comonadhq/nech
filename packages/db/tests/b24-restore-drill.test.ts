import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeSha256Hex, type Result } from "@nech/auth";
import {
  applyRestorePlan,
  createHttpMalwareScanner,
  createLayeredMalwareScanner,
  createMemoryArtefactObjectStore,
  createSupabaseArtefactObjectStore,
  isRecord,
  resolveMalwareScannerFromEnv,
  resolveSupabaseStorageConfigFromEnv,
  runExportExpirySweep,
  runWorkspaceExport,
} from "@nech/runtime";
import type { RestoreFix } from "@nech/domain";
import type { Sql } from "postgres";
import {
  parseRestoreOptions,
  planRestoreDrill,
  runRestoreDrill,
} from "../../../tooling/restore-drill";
import { createRlsDb } from "../src";
import { databaseUrl, withMigrationDatabase } from "./support/temp-db";
import {
  ADMIN_URL,
  WORKER_RUNTIME_URL,
  readLocalSupabaseStorageEnv,
} from "./test-env";

function value<T>(result: Result<T, { readonly _tag: string }>) {
  if (!result.ok) throw new Error(result.error._tag);
  return result.value;
}
const bytes = Buffer.from("restored text");
const hash = computeSha256Hex(bytes);

async function seedWorkspace(db: Sql) {
  const workspaceId = randomUUID(),
    owner = randomUUID(),
    recipient = randomUUID(),
    conversation = randomUUID();
  await db`insert into public.workspaces(id,slug,name) values (${workspaceId},${"ws-" + workspaceId},'Restore')`;
  await db`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values
    (${owner},${workspaceId},'human','owner',gen_random_uuid(),'Owner'),(${recipient},${workspaceId},'agent','member',null,'Recipient')`;
  await db`insert into public.conversations(id,workspace_id,kind) values (${conversation},${workspaceId},'public_channel')`;
  await db`insert into public.channels(conversation_id,workspace_id,slug,name) values (${conversation},${workspaceId},'general','General')`;
  await db`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values
    (${workspaceId},${conversation},${owner},'owner'),(${workspaceId},${conversation},${recipient},'member')`;
  return { workspaceId, owner, recipient, conversation };
}

async function version(
  db: Sql,
  {
    workspaceId,
    owner,
    conversation,
  }: Awaited<ReturnType<typeof seedWorkspace>>,
  status: "scanning" | "clean" | "pending",
) {
  const artefact = randomUUID(),
    id = randomUUID();
  const key = [workspaceId, artefact, id].join("/");
  await db`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number)
    values (${artefact},${workspaceId},${conversation},${owner},'Document',1)`;
  await db`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,
    size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scan_attempt,scan_lease_token,scan_lease_expires_at,scanned_at,idempotency_key,payload_hash)
    values (${id},${workspaceId},${conversation},${artefact},1,${owner},'test.txt','text/plain','text/plain',
    ${bytes.length},${hash},'artefacts',${key},${status},1,${status === "scanning" ? randomUUID() : null},
    case when ${status}='scanning' then now()-interval '1 hour' end,case when ${status}='clean' then now() end,${id},${hash})`;
  return { id, key };
}

async function seedLeases(db: Sql) {
  const ws = await seedWorkspace(db);
  const { workspaceId, owner, recipient, conversation } = ws;
  const scan = await version(db, ws, "scanning");
  const handoff = randomUUID(),
    handoffExport = randomUUID(),
    workspaceExport = randomUUID();
  await db`insert into public.handoffs(id,workspace_id,conversation_id,sender_participant_id,recipient_participant_id,
    title,objective,summary,expected_result,idempotency_key,payload_hash)
    values (${handoff},${workspaceId},${conversation},${owner},${recipient},'Title','Objective','Summary','Result','handoff',${hash})`;
  await db`insert into public.handoff_exports(id,workspace_id,conversation_id,handoff_id,requested_by_participant_id,status,attempt,
    lease_token,lease_expires_at,idempotency_key,payload_hash)
    values (${handoffExport},${workspaceId},${conversation},${handoff},${owner},'exporting',1,gen_random_uuid(),now()-interval '1 hour','export',${hash})`;
  await db`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key)
    values (${workspaceExport},${workspaceId},${owner},'exporting',1,1,now()-interval '1 hour','export')`;
  await db`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
    values (${workspaceId},${owner},'workspace.export_requested','workspace_export',${workspaceExport})`;
  return { ...ws, scan, handoffExport, workspaceExport };
}

function leases(db: Sql, workspaceId: string) {
  return db`select id,scan_status as status,scan_attempt as attempt,scan_lease_token::text as lease_token,scan_lease_expires_at as lease_expires_at
    from public.artefact_versions where workspace_id=${workspaceId}
    union all select id,status,attempt,lease_token::text,lease_expires_at from public.handoff_exports where workspace_id=${workspaceId}
    union all select id,status,attempt,lease_token::text,lease_expires_at from public.workspace_exports where workspace_id=${workspaceId} order by id`;
}

function drillEnv(name: string, storageUrl?: string): NodeJS.ProcessEnv {
  const storage = readLocalSupabaseStorageEnv();
  return {
    NECH_RESTORE_ADMIN_DATABASE_URL: databaseUrl(ADMIN_URL, name),
    WORKER_DATABASE_URL: databaseUrl(WORKER_RUNTIME_URL, name),
    NECH_STORAGE_URL: storageUrl ?? storage.url,
    NECH_STORAGE_SERVICE_KEY: storage.serviceRoleKey,
    NODE_ENV: "test",
    NECH_AV_LOCAL_ONLY: "1",
  };
}

async function withIsolatedStorageServer<T>(
  run: (url: string) => Promise<T>,
): Promise<T> {
  const memory = createMemoryArtefactObjectStore();
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(request) {
      const path = new URL(request.url).pathname;
      const bucketMatch = /^\/storage\/v1\/bucket\/([^/]+)$/u.exec(path);
      if (request.method === "GET" && bucketMatch?.[1] !== undefined) {
        return Response.json({
          id: bucketMatch[1],
          name: bucketMatch[1],
          public: false,
        });
      }
      if (request.method === "POST" && path === "/storage/v1/bucket") {
        return Response.json({ ok: true }, { status: 201 });
      }
      const listMatch = /^\/storage\/v1\/object\/list\/([^/]+)$/u.exec(path);
      if (request.method === "POST" && listMatch?.[1] !== undefined) {
        const body: unknown = await request.json();
        if (
          typeof body !== "object" ||
          body === null ||
          !("prefix" in body) ||
          typeof body.prefix !== "string" ||
          !("limit" in body) ||
          typeof body.limit !== "number" ||
          !("offset" in body) ||
          typeof body.offset !== "number"
        )
          return new Response(null, { status: 400 });
        const bucket = listMatch[1];
        const prefix = body.prefix.replace(/\/$/u, "");
        if (prefix === "") {
          const roots = value(
            (await memory.listRootFolders?.(bucket)) ?? { ok: true, value: [] },
          );
          return Response.json(
            roots
              .slice(body.offset, body.offset + body.limit)
              .map((name) => ({ id: null, name })),
          );
        }
        const entries = value(await memory.listObjectEntries(bucket, prefix));
        const direct: {
          id: string | null;
          name: string;
          created_at?: string | null;
        }[] = [];
        const seenFolders = new Set<string>();
        const expectedPrefix = prefix + "/";
        for (const entry of entries) {
          if (!entry.name.startsWith(expectedPrefix)) continue;
          const rest = entry.name.slice(expectedPrefix.length);
          const slash = rest.indexOf("/");
          if (slash >= 0) {
            const folder = rest.slice(0, slash);
            if (!seenFolders.has(folder)) {
              seenFolders.add(folder);
              direct.push({ id: null, name: folder });
            }
          } else if (!entry.folder) {
            direct.push({
              id: entry.name,
              name: rest,
              created_at: entry.created_at,
            });
          }
        }
        direct.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        return Response.json(
          direct.slice(body.offset, body.offset + body.limit),
        );
      }
      const objMatch = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/u.exec(path);
      if (objMatch?.[1] !== undefined && objMatch[2] !== undefined) {
        const [, bucket, key] = objMatch;
        if (request.method === "POST" || request.method === "PUT") {
          const buf = new Uint8Array(await request.arrayBuffer());
          const res = await memory.putObject({
            bucket,
            objectKey: key,
            bytes: buf,
            contentType:
              request.headers.get("content-type") ?? "application/octet-stream",
          });
          return res.ok
            ? Response.json({ Key: key })
            : new Response(null, { status: 409 });
        }
        if (request.method === "GET" || request.method === "HEAD") {
          const res = await memory.getObject(bucket, key);
          if (!res.ok) return new Response(null, { status: 404 });
          return new Response(
            request.method === "HEAD" ? null : new Uint8Array(res.value.bytes),
            {
              status: 200,
              headers: {
                "content-type":
                  res.value.contentType ?? "application/octet-stream",
                "content-length": String(res.value.bytes.length),
              },
            },
          );
        }
        if (request.method === "DELETE") {
          await memory.deleteObject(bucket, key);
          return new Response(null, { status: 200 });
        }
      }
      return new Response(null, { status: 404 });
    },
  });
  try {
    return await run(server.url.origin);
  } finally {
    await server.stop(true);
  }
}

async function invoke(env: NodeJS.ProcessEnv, ...args: string[]) {
  let receipt: unknown;
  const code = await runRestoreDrill(args, env, (result) => {
    receipt = result;
  });
  return { code, receipt };
}

describe("[control:b24-restore-drill]", () => {
  test("the workspace claim fence protects B and a cluster receipt identifies both claimed exports", async () => {
    await withIsolatedStorageServer(async (storageUrl) => {
      await withMigrationDatabase(async (db, name, files, apply) => {
        for (const file of files) await apply(file);
        const a = await seedLeases(db),
          b = await seedLeases(db);
        const env = drillEnv(name, storageUrl);
        const store = createSupabaseArtefactObjectStore(
          value(resolveSupabaseStorageConfigFromEnv(env)),
        );
        try {
          for (const bucket of ["artefacts", "workspace-exports"])
            value(await store.ensurePrivateBucket(bucket));
          for (const ws of [a, b])
            value(
              await store.putObject({
                bucket: "artefacts",
                objectKey: ws.scan.key,
                bytes,
                contentType: "text/plain",
              }),
            );
          const beforeB = await leases(db, b.workspaceId);
          expect(beforeB).toHaveLength(3);
          await db`revoke execute on function private.claim_workspace_export_in_tx(integer) from nech_worker`;
          const scoped = await invoke(
            env,
            "--apply",
            "--workspace",
            a.workspaceId,
          );
          expect(scoped.code).toBe(0);
          expect(scoped.receipt).toMatchObject({
            fixes: expect.arrayContaining([
              expect.objectContaining({
                _tag: "reclaim_scan",
                id: a.scan.id,
                outcome: "committed",
              }),
              expect.objectContaining({
                _tag: "reclaim_handoff_export",
                id: a.handoffExport,
                outcome: "ready",
              }),
            ]),
            deferred: [
              {
                reason: "unscoped_claim",
                workspaceId: a.workspaceId,
                id: a.workspaceExport,
              },
            ],
            unrecoverable: [],
          });
          expect(await leases(db, b.workspaceId)).toEqual(beforeB);
          await db`grant execute on function private.claim_workspace_export_in_tx(integer) to nech_worker`;
          const cluster = await invoke(env, "--apply");
          expect(cluster.code).toBe(0);
          expect(cluster.receipt).toMatchObject({
            fixes: expect.arrayContaining(
              [a, b].map((ws) =>
                expect.objectContaining({
                  _tag: "reclaim_workspace_export",
                  exportId: ws.workspaceExport,
                  outcome: "ready",
                }),
              ),
            ),
          });
          expect(await invoke(env, "--apply")).toEqual({
            code: 0,
            receipt: { fixes: [], deferred: [], unrecoverable: [] },
          });
        } finally {
          for (const ws of [a, b])
            for (const bucket of ["artefacts", "workspace-exports"]) {
              for (const entry of value(
                await store.listObjectEntries(bucket, ws.workspaceId),
              ))
                if (!entry.folder)
                  value(await store.deleteObject(bucket, entry.name));
            }
        }
      });
    });
  }, 30000);

  test("two applies defer one expired delivery and preserve its lease", async () => {
    await withIsolatedStorageServer(async (storageUrl) => {
      await withMigrationDatabase(async (db, name, files, apply) => {
        for (const file of files) await apply(file);
        const { workspaceId, owner, recipient, conversation } =
          await seedWorkspace(db);
        const connection = randomUUID(),
          message = randomUUID(),
          outbox = randomUUID(),
          id = randomUUID();
        await db`insert into public.connections(id,workspace_id,participant_id,transport,provider) values (${connection},${workspaceId},${recipient},'mcp','chatgpt')`;
        await db`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks)
          values (${message},${workspaceId},${conversation},${owner},1,'message',${hash},'[{"type":"text","text":"test"}]')`;
        await db`insert into public.outbox_events(id,workspace_id,conversation_id,message_id,event_type) values (${outbox},${workspaceId},${conversation},${message},'message.appended')`;
        await db`insert into public.deliveries(id,workspace_id,outbox_id,message_id,recipient_participant_id,connection_id,status,lease_token,lease_expires_at,expires_at)
          values (${id},${workspaceId},${outbox},${message},${recipient},${connection},'leased',4,now()-interval '1 hour',now()+interval '1 day')`;
        const row = () =>
          db`select status,lease_token,lease_expires_at from public.deliveries where id=${id}`;
        const before = await row();
        const env = {
          ...drillEnv(name, storageUrl),
          NECH_AV_LOCAL_ONLY: undefined,
        };
        const one = await invoke(env, "--apply");
        expect(one).toEqual({
          code: 0,
          receipt: {
            fixes: [],
            deferred: [{ reason: "delivery_sweep", workspaceId, id }],
            unrecoverable: [],
          },
        });
        expect(await row()).toEqual(before);
        expect(await invoke(env, "--apply")).toEqual(one);
        expect(await row()).toEqual(before);
      });
    });
  }, 30000);

  test("dry run preserves missing blobs and apply repairs due rows and counters while reporting both frozen rows", async () => {
    await withMigrationDatabase(async (db, name, files, apply) => {
      for (const file of files) await apply(file);
      const ws = await seedWorkspace(db),
        { workspaceId, owner } = ws;
      const pending = await version(db, ws, "pending"),
        clean = await version(db, ws, "clean"),
        ready = randomUUID();
      await db`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,idempotency_key,storage_bucket,storage_object_key,size_bytes,sha256,manifest_sha256,completed_at,expires_at)
        values (${ready},${workspaceId},${owner},'ready','ready','workspace-exports',${workspaceId + "/exports/" + ready + "/0.zip"},42,${hash},${hash},now(),now()+interval '7 days')`;
      await db`update public.usage_storage set used_bytes=99 where workspace_id=${workspaceId}`;
      await db`insert into private.ai_usage_events(workspace_id,actor_participant_id,operation,prompt_id,prompt_version,prompt_sha256,provider,model,status,fallback_used,input_tokens,output_tokens,latency_ms,created_memory_ids,idempotency_key_sha256,payload_hash)
        values (${workspaceId},${owner},'memory.extract_candidates','memory.extract_candidates',1,${hash},'test','test','ok',false,19,4,1,'{}',${hash},${hash})`;
      await db`update public.usage_counters set messages_count=4,ai_tokens=92,operator_ai_tokens=3 where workspace_id=${workspaceId}`;
      const frozen = async () => [
        ...(await db`select * from public.artefact_versions where id=${clean.id}`),
        ...(await db`select * from public.workspace_exports where id=${ready}`),
      ];
      const before = await frozen();
      const env = drillEnv(name);
      const dry = await invoke(
        { ...env, WORKER_DATABASE_URL: undefined },
        "--workspace",
        workspaceId,
      );
      const unrecoverable = [
        { kind: "clean_version", workspaceId, id: clean.id },
        { kind: "ready_export", workspaceId, id: ready },
      ];
      expect(dry).toEqual({
        code: 3,
        receipt: {
          fixes: [
            { _tag: "fail_missing_version", id: pending.id, workspaceId },
            { _tag: "reconcile_storage", id: workspaceId, workspaceId },
            {
              _tag: "reconcile_counters",
              id: new Date().toISOString().slice(0, 7) + "-01",
              workspaceId,
            },
          ],
          unrecoverable,
          deferred: [],
        },
      });
      expect([
        ...(await db`select scan_status from public.artefact_versions where id=${pending.id}`),
      ]).toEqual([{ scan_status: "pending" }]);
      const run = await invoke(env, "--workspace", workspaceId, "--apply");
      expect(run.code).toBe(3);
      expect([
        ...(await db`select scan_status,scan_verdict from public.artefact_versions where id=${pending.id}`),
      ]).toEqual([
        { scan_status: "scan_failed", scan_verdict: "RESTORE_BLOB_MISSING" },
      ]);
      expect([
        ...(await db`select used_bytes::int from public.usage_storage where workspace_id=${workspaceId}`),
      ]).toEqual([{ used_bytes: 2 * bytes.length }]);
      expect([
        ...(await db`select messages_count::int,ai_tokens::int from public.usage_counters where workspace_id=${workspaceId}`),
      ]).toEqual([{ messages_count: 0, ai_tokens: 20 }]);
      expect(await invoke(env, "--apply", "--workspace", workspaceId)).toEqual({
        code: 3,
        receipt: { fixes: [], deferred: [], unrecoverable },
      });
      expect(await frozen()).toEqual(before);
    });
  }, 30000);
});

describe("[control:b24-storage-reconcile]", () => {
  test("planning and applying preserve young and referenced objects on both sides of the grace boundary", async () => {
    await withMigrationDatabase(async (admin, name, files, apply) => {
      for (const file of files) await apply(file);
      const ws = await seedWorkspace(admin);
      const { workspaceId } = ws;
      const ref = await version(admin, ws, "clean");
      const options = parseRestoreOptions([
        "--workspace",
        workspaceId,
        "--grace-hours",
        "1",
      ]);
      const store = createMemoryArtefactObjectStore();
      const now = Date.now(),
        cutoff = now - options.graceMs;
      const old = workspaceId + "/exports/deep/old.zip",
        young = workspaceId + "/young";
      store.setRawObject("artefacts", ref.key, bytes, "text/plain", cutoff - 1);
      store.setRawObject("artefacts", young, bytes, "text/plain", cutoff + 1);
      store.setRawObject(
        "workspace-exports",
        old,
        bytes,
        "application/zip",
        cutoff,
      );
      const listing = { listObjectEntries: store.listObjectEntries };
      const plan = await planRestoreDrill(admin, listing, options, now);
      const fix: RestoreFix = {
        _tag: "delete_orphan",
        workspaceId,
        id: "workspace-exports/" + old,
      };
      expect(plan.fixes.filter((row) => row._tag === "delete_orphan")).toEqual([
        fix,
      ]);
      expect(plan.unrecoverable).toEqual([]);
      expect(store.hasObject("workspace-exports", old)).toBe(true);
      const db = createRlsDb({
        connectionString: databaseUrl(WORKER_RUNTIME_URL, name),
      });
      try {
        const deps = {
          db,
          objectStore: store,
          scope: options.scope,
          resolveScanner: () =>
            resolveMalwareScannerFromEnv({ NECH_AV_LOCAL_ONLY: "1" }),
        };
        expect((await applyRestorePlan(plan, deps)).fixes).toContainEqual({
          ...fix,
          status: "applied",
          outcome: "deleted",
        });
        expect(store.hasObject("workspace-exports", old)).toBe(false);
        expect(store.hasObject("artefacts", ref.key)).toBe(true);
        expect(store.hasObject("artefacts", young)).toBe(true);
        expect(
          (await planRestoreDrill(admin, listing, options, now)).fixes,
        ).toEqual([]);
      } finally {
        await db.close();
      }
    });
  }, 30000);

  test("pinned Storage lists every page and nested folder and accepts each successful delete status", async () => {
    const calls: string[] = [];
    const ws = randomUUID();
    const timestamp = new Date().toISOString();
    const codes = [200, 204, 404];
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (request.method === "DELETE") {
          calls.push(path);
          return new Response(null, { status: codes.shift() ?? 500 });
        }
        const body: unknown = await request.json();
        if (
          typeof body !== "object" ||
          body === null ||
          !("prefix" in body) ||
          !("offset" in body) ||
          !("limit" in body) ||
          body.limit !== 100
        )
          return new Response(null, { status: 400 });
        calls.push(
          path + "/" + String(body.prefix) + "/" + String(body.offset),
        );
        if (body.prefix === ws && body.offset === 0)
          return Response.json([
            { name: "folder", id: null },
            ...Array.from({ length: 99 }, (_, index) => ({
              id: String(index),
              name: "a" + index,
              created_at: timestamp,
            })),
          ]);
        if (body.prefix === ws && body.offset === 100)
          return Response.json([
            { id: "last", name: "last", created_at: timestamp },
          ]);
        if (body.prefix === ws + "/folder" && body.offset === 0)
          return Response.json([
            { id: "nested", name: "nested", created_at: timestamp },
          ]);
        return new Response(null, { status: 400 });
      },
    });
    try {
      const store = createSupabaseArtefactObjectStore(
        value(
          resolveSupabaseStorageConfigFromEnv({
            NECH_STORAGE_URL: server.url.origin,
            NECH_STORAGE_SERVICE_KEY: "test-key",
            NODE_ENV: "test",
          }),
        ),
      );
      const listed = value(await store.listObjectEntries("artefacts", ws));
      expect(listed).toHaveLength(102);
      expect(listed.at(-1)).toEqual({
        name: ws + "/folder/nested",
        folder: false,
        created_at: timestamp,
      });
      expect(listed[100]).toEqual({
        name: ws + "/last",
        folder: false,
        created_at: timestamp,
      });
      for (let index = 0; index < 3; index++)
        expect(await store.deleteObject("artefacts", ws + "/last")).toEqual({
          ok: true,
          value: undefined,
        });
      expect(calls).toEqual([
        "/storage/v1/object/list/artefacts/" + ws + "/0",
        "/storage/v1/object/list/artefacts/" + ws + "/100",
        "/storage/v1/object/list/artefacts/" + ws + "/folder/0",
        ...Array(3).fill("/storage/v1/object/artefacts/" + ws + "/last"),
      ]);
    } finally {
      await server.stop(true);
    }
  });
});

test("the CLI defaults to a 24 hour dry run and rejects invalid flags before connecting", () => {
  expect(parseRestoreOptions([])).toEqual({
    apply: false,
    scope: { _tag: "cluster" },
    graceMs: 86400000,
  });
  for (const args of [
    ["--grace-hours", "0.9"],
    ["--grace-hours", "NaN"],
    ["--grace-hours", "Infinity"],
    ["--workspace", "invalid"],
    ["--wrong"],
  ]) {
    const result = Bun.spawnSync(
      [process.execPath, "tooling/restore-drill.ts", ...args],
      { cwd: new URL("../../..", import.meta.url).pathname },
    );
    expect(result.exitCode).toBe(1);
    expect(result.stderr.toString()).toContain(args[0] ?? "");
  }
});

test("restore drill enforces UK or EEA residency before opening database, storage, or scanner connections", async () => {
  const validEnv: NodeJS.ProcessEnv = {
    NODE_ENV: "production",
    NECH_RESIDENCY_ENFORCE: "true",
    NECH_RESTORE_ADMIN_DATABASE_URL:
      "postgresql://postgres:secret@aws-0-eu-west-2.pooler.supabase.com:5432/postgres",
    WORKER_DATABASE_URL:
      "postgresql://nech_worker_runtime:secret@aws-0-eu-west-2.pooler.supabase.com:5432/postgres",
    NECH_STORAGE_URL: "https://eu-west-2.supabase.co",
    NECH_STORAGE_SERVICE_KEY: "service-role-key",
    NECH_AV_SCANNER_URL: "https://scan.lhr.fly.dev",
    NECH_AV_SCANNER_TOKEN: "scanner-token",
  };
  for (const [setting, badUrl] of [
    [
      "NECH_RESTORE_ADMIN_DATABASE_URL",
      "postgresql://postgres:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    ],
    [
      "WORKER_DATABASE_URL",
      "postgresql://nech_worker_runtime:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    ],
    ["NECH_STORAGE_URL", "https://us-east-1.supabase.co"],
    ["NECH_AV_SCANNER_URL", "https://scan.iad.fly.dev"],
  ] as const) {
    await expect(
      runRestoreDrill(
        ["--apply"],
        { ...validEnv, [setting]: badUrl },
        () => {},
      ),
    ).rejects.toThrow(`Residency violation for ${setting}`);
  }
});

test("cluster apply drains an older pending workspace export to reclaim the planned expired export", async () => {
  await withIsolatedStorageServer(async (storageUrl) => {
    await withMigrationDatabase(async (db, name, files, apply) => {
      for (const file of files) await apply(file);
      const pendingWs = await seedWorkspace(db);
      const expiredWs = await seedWorkspace(db);
      const pendingId = randomUUID();
      const expiredId = randomUUID();
      await db`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,idempotency_key,created_at)
        values (${pendingId},${pendingWs.workspaceId},${pendingWs.owner},'pending',0,0,'pending-older',now()-interval '2 hours')`;
      await db`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${pendingWs.workspaceId},${pendingWs.owner},'workspace.export_requested','workspace_export',${pendingId})`;
      await db`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${expiredId},${expiredWs.workspaceId},${expiredWs.owner},'exporting',1,1,now()-interval '30 minutes','expired-newer',now()-interval '1 hour')`;
      await db`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${expiredWs.workspaceId},${expiredWs.owner},'workspace.export_requested','workspace_export',${expiredId})`;
      const env = drillEnv(name, storageUrl);
      const store = createSupabaseArtefactObjectStore(
        value(resolveSupabaseStorageConfigFromEnv(env)),
      );
      try {
        for (const bucket of ["artefacts", "workspace-exports"])
          value(await store.ensurePrivateBucket(bucket));
        const first = await invoke(env, "--apply");
        expect(first).toEqual({
          code: 0,
          receipt: {
            fixes: [
              {
                _tag: "reclaim_workspace_export",
                workspaceId: expiredWs.workspaceId,
                id: expiredId,
                status: "applied",
                outcome: "ready",
                exportId: expiredId,
              },
            ],
            deferred: [],
            unrecoverable: [],
          },
        });
        expect([
          ...(await db`select id, status from public.workspace_exports where id in (${pendingId}, ${expiredId}) order by created_at asc`),
        ]).toEqual([
          { id: pendingId, status: "ready" },
          { id: expiredId, status: "ready" },
        ]);
        const second = await invoke(env, "--apply");
        expect(second).toEqual({
          code: 0,
          receipt: { fixes: [], deferred: [], unrecoverable: [] },
        });
      } finally {
        for (const ws of [pendingWs, expiredWs])
          for (const entry of value(
            await store.listObjectEntries("workspace-exports", ws.workspaceId),
          ))
            if (!entry.folder)
              value(await store.deleteObject("workspace-exports", entry.name));
      }
    });
  });
}, 30000);

test("restore apply grants the 300s scan lease when using a remote malware scanner", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const ws = await seedWorkspace(admin);
    const scan = await version(admin, ws, "scanning");
    const store = createMemoryArtefactObjectStore();
    store.setRawObject("artefacts", scan.key, bytes, "text/plain", Date.now());
    let observedLeaseSeconds = 0;
    const remoteScanner = createLayeredMalwareScanner(
      resolveMalwareScannerFromEnv({ NECH_AV_LOCAL_ONLY: "1" }),
      createHttpMalwareScanner({
        url: "https://scanner.example.test",
        token: "test-token",
        fetch: async () => {
          const rows =
            await admin`select extract(epoch from (scan_lease_expires_at - now()))::double precision as remaining from public.artefact_versions where id = ${scan.id}`;
          observedLeaseSeconds = Number(rows[0]?.remaining ?? 0);
          return Response.json({ verdict: "clean" });
        },
      }),
    );
    const db = createRlsDb({
      connectionString: databaseUrl(WORKER_RUNTIME_URL, name),
    });
    try {
      const receipt = await applyRestorePlan(
        {
          fixes: [
            {
              _tag: "reclaim_scan",
              workspaceId: ws.workspaceId,
              id: scan.id,
            },
          ],
          deferred: [],
          unrecoverable: [],
        },
        {
          db,
          objectStore: store,
          scope: { _tag: "workspace", workspaceId: ws.workspaceId },
          resolveScanner: () => remoteScanner,
        },
      );
      expect(receipt.fixes).toEqual([
        {
          _tag: "reclaim_scan",
          workspaceId: ws.workspaceId,
          id: scan.id,
          status: "applied",
          outcome: "committed",
        },
      ]);
      expect(observedLeaseSeconds).toBeGreaterThan(240);
      expect(observedLeaseSeconds).toBeLessThanOrEqual(305);
    } finally {
      await db.close();
    }
  });
}, 30000);

test("cluster restore drill discovers and sweeps aged orphans for workspaces absent from public.workspaces", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const live = await seedWorkspace(admin);
    const missingWorkspaceId = randomUUID();
    const orphanKey = `${missingWorkspaceId}/exports/${randomUUID()}/0.zip`;
    const store = createMemoryArtefactObjectStore();
    const options = parseRestoreOptions(["--grace-hours", "1"]);
    const now = Date.now();
    store.setRawObject(
      "workspace-exports",
      orphanKey,
      bytes,
      "application/zip",
      now - options.graceMs,
    );
    expect(live.workspaceId).toBeTruthy();
    const plan = await planRestoreDrill(admin, store, options, now);
    expect(plan.fixes).toContainEqual({
      _tag: "delete_orphan",
      workspaceId: missingWorkspaceId,
      id: "workspace-exports/" + orphanKey,
    });
    const db = createRlsDb({
      connectionString: databaseUrl(WORKER_RUNTIME_URL, name),
    });
    try {
      await applyRestorePlan(plan, {
        db,
        objectStore: store,
        scope: options.scope,
        resolveScanner: () =>
          resolveMalwareScannerFromEnv({ NECH_AV_LOCAL_ONLY: "1" }),
      });
      expect(store.hasObject("workspace-exports", orphanKey)).toBe(false);
    } finally {
      await db.close();
    }
  });
}, 30000);

test("apply with --plan deletes only reviewed orphans and preserves objects that age past grace later", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const ws = await seedWorkspace(admin);
    const now = Date.now();
    const graceMs = 3_600_000;
    const reviewedKey = `${ws.workspaceId}/exports/reviewed/0.zip`;
    const laterKey = `${ws.workspaceId}/exports/later/0.zip`;
    const memory = createMemoryArtefactObjectStore();
    memory.setRawObject(
      "workspace-exports",
      reviewedKey,
      bytes,
      "application/zip",
      now - graceMs - 60_000,
    );
    memory.setRawObject(
      "workspace-exports",
      laterKey,
      bytes,
      "application/zip",
      now - graceMs + 500,
    );
    const dryPlan = await planRestoreDrill(
      admin,
      memory,
      parseRestoreOptions([
        "--workspace",
        ws.workspaceId,
        "--grace-hours",
        "1",
      ]),
      now,
    );
    expect(dryPlan.fixes).toEqual([
      {
        _tag: "delete_orphan",
        workspaceId: ws.workspaceId,
        id: "workspace-exports/" + reviewedKey,
      },
    ]);
    const planFile = join(tmpdir(), `b24-plan-${randomUUID()}.json`);
    writeFileSync(planFile, JSON.stringify(dryPlan));
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        const listMatch = /^\/storage\/v1\/object\/list\/([^/]+)$/u.exec(path);
        if (request.method === "POST" && listMatch?.[1] !== undefined) {
          const body: unknown = await request.json();
          if (
            typeof body !== "object" ||
            body === null ||
            !("prefix" in body) ||
            typeof body.prefix !== "string" ||
            !("limit" in body) ||
            typeof body.limit !== "number" ||
            !("offset" in body) ||
            typeof body.offset !== "number"
          )
            return new Response(null, { status: 400 });
          const bucket = listMatch[1];
          const prefix = body.prefix.replace(/\/$/u, "");
          const entries = value(await memory.listObjectEntries(bucket, prefix));
          const direct: {
            id: string | null;
            name: string;
            created_at?: string | null;
          }[] = [];
          const seenFolders = new Set<string>();
          const expectedPrefix = prefix + "/";
          for (const entry of entries) {
            if (!entry.name.startsWith(expectedPrefix)) continue;
            const rest = entry.name.slice(expectedPrefix.length);
            const slash = rest.indexOf("/");
            if (slash >= 0) {
              const folder = rest.slice(0, slash);
              if (!seenFolders.has(folder)) {
                seenFolders.add(folder);
                direct.push({ id: null, name: folder });
              }
            } else if (!entry.folder) {
              direct.push({
                id: entry.name,
                name: rest,
                created_at: entry.created_at,
              });
            }
          }
          return Response.json(
            direct.slice(body.offset, body.offset + body.limit),
          );
        }
        const objMatch = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/u.exec(path);
        if (objMatch?.[1] !== undefined && objMatch[2] !== undefined) {
          const [, bucket, key] = objMatch;
          if (request.method === "DELETE") {
            await memory.deleteObject(bucket, key);
            return new Response(null, { status: 200 });
          }
          if (request.method === "GET" || request.method === "HEAD") {
            const res = await memory.getObject(bucket, key);
            if (!res.ok) return new Response(null, { status: 404 });
            return new Response(
              request.method === "HEAD"
                ? null
                : new Uint8Array(res.value.bytes),
              { status: 200 },
            );
          }
        }
        return new Response(null, { status: 404 });
      },
    });
    try {
      await Bun.sleep(600);
      const env = drillEnv(name, server.url.origin);
      const result = await invoke(
        env,
        "--apply",
        "--workspace",
        ws.workspaceId,
        "--grace-hours",
        "1",
        "--plan",
        planFile,
      );
      expect(result.code).toBe(0);
      expect(memory.hasObject("workspace-exports", reviewedKey)).toBe(false);
      expect(memory.hasObject("workspace-exports", laterKey)).toBe(true);
    } finally {
      await server.stop(true);
      rmSync(planFile, { force: true });
    }
  });
}, 30000);

test("restore snapshot ignores intentionally purged, revoked, expired, and workspace-deleted missing blobs while preserving retained revoked blobs", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const ws = await seedWorkspace(admin);
    const deletedWs = await seedWorkspace(admin);
    const purged = await version(admin, ws, "clean");
    const revokedVersion = await version(admin, ws, "clean");
    const revokedParent = await version(admin, ws, "clean");
    const retainedRevoked = await version(admin, ws, "clean");
    await version(admin, deletedWs, "clean");
    const expiredExport = randomUUID();
    await admin`update public.artefact_versions set revoked_at = now(), revoked_by_participant_id = ${ws.owner}, purge_claimed_at = now() where id = ${purged.id}`;
    await admin`update public.artefact_versions set revoked_at = now(), revoked_by_participant_id = ${ws.owner} where id in (${revokedVersion.id}, ${retainedRevoked.id})`;
    await admin`update public.artefacts set revoked_at = now(), revoked_by_participant_id = ${ws.owner} where id = (select artefact_id from public.artefact_versions where id = ${revokedParent.id})`;
    await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,idempotency_key,storage_bucket,storage_object_key,size_bytes,sha256,manifest_sha256,completed_at,expires_at)
      values (${expiredExport},${ws.workspaceId},${ws.owner},'ready','expired-ready','workspace-exports',${ws.workspaceId + "/exports/" + expiredExport + "/0.zip"},42,${hash},${hash},now()-interval '8 days',now()-interval '1 day')`;
    await admin`update public.workspaces set deletion_scheduled_at = now()-interval '8 days', deletion_due_at = now()-interval '1 day', deletion_requested_by_participant_id = ${deletedWs.owner}, deletion_storage_purged_at = now() where id = ${deletedWs.workspaceId}`;
    const store = createMemoryArtefactObjectStore();
    const now = Date.now();
    const options = parseRestoreOptions(["--grace-hours", "1"]);
    store.setRawObject(
      "artefacts",
      retainedRevoked.key,
      bytes,
      "text/plain",
      now - options.graceMs - 60_000,
    );
    const plan = await planRestoreDrill(admin, store, options, now);
    expect(plan.unrecoverable).toEqual([]);
    expect(plan.fixes.filter((f) => f._tag === "delete_orphan")).toEqual([]);
  });
}, 30000);

test("restore drill probes physical object presence with probeObject so rolled-back storage.objects rows cannot mask missing blobs", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const ws = await seedWorkspace(admin);
    const clean = await version(admin, ws, "clean");
    const ready = randomUUID();
    const readyKey = ws.workspaceId + "/exports/" + ready + "/0.zip";
    await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,idempotency_key,storage_bucket,storage_object_key,size_bytes,sha256,manifest_sha256,completed_at,expires_at)
      values (${ready},${ws.workspaceId},${ws.owner},'ready','ready-ghost','workspace-exports',${readyKey},42,${hash},${hash},now(),now()+interval '7 days')`;
    const now = Date.now();
    const memory = createMemoryArtefactObjectStore();
    memory.setRawObject("artefacts", clean.key, bytes, "text/plain", now);
    memory.setRawObject(
      "workspace-exports",
      readyKey,
      bytes,
      "application/zip",
      now,
    );
    const headed: string[] = [];
    const ghostListing = {
      listObjectEntries: memory.listObjectEntries,
      listRootFolders: memory.listRootFolders,
      probeObject: async (bucket: string, key: string) => {
        headed.push(bucket + "/" + key);
        return { ok: true as const, value: false };
      },
    };
    const plan = await planRestoreDrill(
      admin,
      ghostListing,
      parseRestoreOptions(["--workspace", ws.workspaceId]),
      now,
    );
    expect(headed.sort()).toEqual(
      ["artefacts/" + clean.key, "workspace-exports/" + readyKey].sort(),
    );
    expect(plan.unrecoverable).toEqual([
      { kind: "clean_version", workspaceId: ws.workspaceId, id: clean.id },
      { kind: "ready_export", workspaceId: ws.workspaceId, id: ready },
    ]);
  });
}, 30000);

test("apply with --plan uses fresh unrecoverable diagnostics after blob restoration or loss", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const ws = await seedWorkspace(admin);
    const clean = await version(admin, ws, "clean");
    const memory = createMemoryArtefactObjectStore();
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        const listMatch = /^\/storage\/v1\/object\/list\/([^/]+)$/u.exec(path);
        if (request.method === "POST" && listMatch?.[1] !== undefined) {
          const body: unknown = await request.json();
          if (
            typeof body !== "object" ||
            body === null ||
            !("prefix" in body) ||
            typeof body.prefix !== "string" ||
            !("limit" in body) ||
            typeof body.limit !== "number" ||
            !("offset" in body) ||
            typeof body.offset !== "number"
          )
            return new Response(null, { status: 400 });
          const bucket = listMatch[1];
          const prefix = body.prefix.replace(/\/$/u, "");
          const entries = value(await memory.listObjectEntries(bucket, prefix));
          const direct: {
            id: string | null;
            name: string;
            created_at?: string | null;
          }[] = [];
          const seenFolders = new Set<string>();
          const expectedPrefix = prefix + "/";
          for (const entry of entries) {
            if (!entry.name.startsWith(expectedPrefix)) continue;
            const rest = entry.name.slice(expectedPrefix.length);
            const slash = rest.indexOf("/");
            if (slash >= 0) {
              const folder = rest.slice(0, slash);
              if (!seenFolders.has(folder)) {
                seenFolders.add(folder);
                direct.push({ id: null, name: folder });
              }
            } else if (!entry.folder) {
              direct.push({
                id: entry.name,
                name: rest,
                created_at: entry.created_at,
              });
            }
          }
          return Response.json(
            direct.slice(body.offset, body.offset + body.limit),
          );
        }
        const objMatch = /^\/storage\/v1\/object\/([^/]+)\/(.+)$/u.exec(path);
        if (objMatch?.[1] !== undefined && objMatch[2] !== undefined) {
          const [, bucket, key] = objMatch;
          if (request.method === "GET" || request.method === "HEAD") {
            const res = await memory.getObject(bucket, key);
            if (!res.ok) return new Response(null, { status: 404 });
            return new Response(
              request.method === "HEAD"
                ? null
                : new Uint8Array(res.value.bytes),
              { status: 200 },
            );
          }
        }
        return new Response(null, { status: 404 });
      },
    });
    const planWithMissing = join(tmpdir(), `b24-missing-${randomUUID()}.json`);
    const planClean = join(tmpdir(), `b24-clean-${randomUUID()}.json`);
    try {
      const env = drillEnv(name, server.url.origin);
      const dryMissing = await invoke(env, "--workspace", ws.workspaceId);
      expect(dryMissing.code).toBe(3);
      writeFileSync(planWithMissing, JSON.stringify(dryMissing.receipt));

      memory.setRawObject(
        "artefacts",
        clean.key,
        bytes,
        "text/plain",
        Date.now(),
      );
      const appliedRestored = await invoke(
        env,
        "--apply",
        "--workspace",
        ws.workspaceId,
        "--plan",
        planWithMissing,
      );
      expect(appliedRestored.code).toBe(0);
      expect(appliedRestored.receipt).toEqual({
        fixes: [
          {
            _tag: "reconcile_storage",
            workspaceId: ws.workspaceId,
            id: ws.workspaceId,
            status: "applied",
            outcome: "reconciled",
          },
        ],
        deferred: [],
        unrecoverable: [],
      });

      const dryPresent = await invoke(env, "--workspace", ws.workspaceId);
      expect(dryPresent.code).toBe(0);
      writeFileSync(planClean, JSON.stringify(dryPresent.receipt));

      await memory.deleteObject("artefacts", clean.key);
      const appliedLost = await invoke(
        env,
        "--apply",
        "--workspace",
        ws.workspaceId,
        "--plan",
        planClean,
      );
      expect(appliedLost).toEqual({
        code: 3,
        receipt: {
          fixes: [],
          deferred: [],
          unrecoverable: [
            {
              kind: "clean_version",
              workspaceId: ws.workspaceId,
              id: clean.id,
            },
          ],
        },
      });
    } finally {
      await server.stop(true);
      rmSync(planWithMissing, { force: true });
      rmSync(planClean, { force: true });
    }
  });
}, 30000);

test("apply with --plan skips already-completed reviewed export repairs without claiming unrelated pending exports", async () => {
  await withIsolatedStorageServer(async (storageUrl) => {
    await withMigrationDatabase(async (admin, name, files, apply) => {
      for (const file of files) await apply(file);
      const wsReviewed = await seedWorkspace(admin);
      const wsUnrelated = await seedWorkspace(admin);
      const reviewedExportId = randomUUID();
      const unrelatedExportId = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${reviewedExportId},${wsReviewed.workspaceId},${wsReviewed.owner},'exporting',1,1,now()-interval '30 minutes','reviewed-expired',now()-interval '2 hours')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${wsReviewed.workspaceId},${wsReviewed.owner},'workspace.export_requested','workspace_export',${reviewedExportId})`;
      const env = drillEnv(name, storageUrl);
      const store = createSupabaseArtefactObjectStore(
        value(resolveSupabaseStorageConfigFromEnv(env)),
      );
      for (const bucket of ["artefacts", "workspace-exports"])
        value(await store.ensurePrivateBucket(bucket));

      const dry = await invoke(env);
      expect(dry.code).toBe(0);
      const planFile = join(tmpdir(), `b24-stale-export-${randomUUID()}.json`);
      writeFileSync(planFile, JSON.stringify(dry.receipt));
      try {
        const completedKey = `${wsReviewed.workspaceId}/exports/${reviewedExportId}/1.zip`;
        const zipBytes = Buffer.alloc(42, 0x50);
        value(
          await store.putObject({
            bucket: "workspace-exports",
            objectKey: completedKey,
            bytes: zipBytes,
            contentType: "application/zip",
          }),
        );
        await admin`update public.workspace_exports
          set status = 'ready', storage_bucket = 'workspace-exports', storage_object_key = ${completedKey},
              size_bytes = ${zipBytes.byteLength}, sha256 = ${hash}, manifest_sha256 = ${hash},
              completed_at = now(), expires_at = now() + interval '7 days', lease_expires_at = null
          where id = ${reviewedExportId}::uuid`;
        await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,idempotency_key,created_at)
          values (${unrelatedExportId},${wsUnrelated.workspaceId},${wsUnrelated.owner},'pending',0,0,'unrelated-pending',now())`;
        await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
          values (${wsUnrelated.workspaceId},${wsUnrelated.owner},'workspace.export_requested','workspace_export',${unrelatedExportId})`;

        const applied = await invoke(env, "--apply", "--plan", planFile);
        expect(applied).toEqual({
          code: 0,
          receipt: { fixes: [], deferred: [], unrecoverable: [] },
        });
        const rows =
          await admin`select status from public.workspace_exports where id = ${unrelatedExportId}::uuid`;
        expect(rows[0]?.status).toBe("pending");
      } finally {
        rmSync(planFile, { force: true });
      }
    });
  });
}, 30000);

test("apply with --plan defers a reviewed export instead of claiming an older unreviewed export, and reclaims reviewed exports ahead of newer pending ones", async () => {
  await withIsolatedStorageServer(async (storageUrl) => {
    await withMigrationDatabase(async (admin, name, files, apply) => {
      for (const file of files) await apply(file);
      const olderPendingWs = await seedWorkspace(admin);
      const expiredWs = await seedWorkspace(admin);
      const newerPendingWs = await seedWorkspace(admin);
      const olderPendingId = randomUUID();
      const expiredId = randomUUID();
      const newerPendingId = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,idempotency_key,created_at)
        values (${olderPendingId},${olderPendingWs.workspaceId},${olderPendingWs.owner},'pending',0,0,'unreviewed-older',now()-interval '2 hours')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${olderPendingWs.workspaceId},${olderPendingWs.owner},'workspace.export_requested','workspace_export',${olderPendingId})`;
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${expiredId},${expiredWs.workspaceId},${expiredWs.owner},'exporting',1,1,now()-interval '30 minutes','reviewed-expired',now()-interval '1 hour')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${expiredWs.workspaceId},${expiredWs.owner},'workspace.export_requested','workspace_export',${expiredId})`;
      const env = drillEnv(name, storageUrl);
      const store = createSupabaseArtefactObjectStore(
        value(resolveSupabaseStorageConfigFromEnv(env)),
      );
      for (const bucket of ["artefacts", "workspace-exports"])
        value(await store.ensurePrivateBucket(bucket));

      const dry = await invoke(env);
      expect(dry.code).toBe(0);
      const planFile = join(
        tmpdir(),
        `b24-reviewed-export-${randomUUID()}.json`,
      );
      writeFileSync(planFile, JSON.stringify(dry.receipt));
      try {
        const blocked = await invoke(env, "--apply", "--plan", planFile);
        expect(blocked).toEqual({
          code: 0,
          receipt: {
            fixes: [
              {
                _tag: "reclaim_workspace_export",
                workspaceId: expiredWs.workspaceId,
                id: expiredId,
                status: "deferred",
                reason: "unscoped_claim",
              },
            ],
            deferred: [
              {
                workspaceId: expiredWs.workspaceId,
                id: expiredId,
                reason: "unscoped_claim",
              },
            ],
            unrecoverable: [],
          },
        });
        expect([
          ...(await admin`select id, status, attempt, lease_token from public.workspace_exports where id in (${olderPendingId}, ${expiredId}) order by created_at asc`),
        ]).toEqual([
          {
            id: olderPendingId,
            status: "pending",
            attempt: 0,
            lease_token: 0,
          },
          {
            id: expiredId,
            status: "exporting",
            attempt: 1,
            lease_token: 1,
          },
        ]);
        expect(
          value(
            await store.listObjectEntries(
              "workspace-exports",
              olderPendingWs.workspaceId + "/exports",
            ),
          ),
        ).toEqual([]);

        await admin`delete from public.workspace_exports where id = ${olderPendingId}::uuid`;
        await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,idempotency_key,created_at)
          values (${newerPendingId},${newerPendingWs.workspaceId},${newerPendingWs.owner},'pending',0,0,'unreviewed-newer',now())`;
        await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
          values (${newerPendingWs.workspaceId},${newerPendingWs.owner},'workspace.export_requested','workspace_export',${newerPendingId})`;

        const applied = await invoke(env, "--apply", "--plan", planFile);
        expect(applied).toEqual({
          code: 0,
          receipt: {
            fixes: [
              {
                _tag: "reclaim_workspace_export",
                workspaceId: expiredWs.workspaceId,
                id: expiredId,
                status: "applied",
                outcome: "ready",
                exportId: expiredId,
              },
            ],
            deferred: [],
            unrecoverable: [],
          },
        });
        expect([
          ...(await admin`select id, status from public.workspace_exports where id in (${expiredId}, ${newerPendingId}) order by created_at asc`),
        ]).toEqual([
          { id: expiredId, status: "ready" },
          { id: newerPendingId, status: "pending" },
        ]);
      } finally {
        rmSync(planFile, { force: true });
      }
    });
  });
}, 30000);

test("apply with --plan preserves a pre-existing archive at the next lease token when delete_orphan is excluded", async () => {
  await withIsolatedStorageServer(async (storageUrl) => {
    await withMigrationDatabase(async (admin, name, files, apply) => {
      for (const file of files) await apply(file);
      const ws = await seedWorkspace(admin);
      const exportId = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${exportId},${ws.workspaceId},${ws.owner},'exporting',1,1,now()-interval '30 minutes','pitr-collision',now()-interval '2 hours')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${ws.workspaceId},${ws.owner},'workspace.export_requested','workspace_export',${exportId})`;
      const env = drillEnv(name, storageUrl);
      const store = createSupabaseArtefactObjectStore(
        value(resolveSupabaseStorageConfigFromEnv(env)),
      );
      for (const bucket of ["artefacts", "workspace-exports"])
        value(await store.ensurePrivateBucket(bucket));

      const nextAttemptKey = `${ws.workspaceId}/exports/${exportId}/2.zip`;
      const preservedBytes = Buffer.from(
        "newer-backup-archive-must-survive",
        "utf8",
      );
      value(
        await store.putObject({
          bucket: "workspace-exports",
          objectKey: nextAttemptKey,
          bytes: preservedBytes,
          contentType: "application/zip",
        }),
      );

      const dry = await invoke(env);
      expect(dry.code).toBe(0);
      if (!isRecord(dry.receipt) || !Array.isArray(dry.receipt.fixes))
        throw new Error("expected restore plan receipt");
      const planFile = join(tmpdir(), `b24-pitr-export-${randomUUID()}.json`);
      const reviewedOnlyExport = {
        ...dry.receipt,
        fixes: dry.receipt.fixes.filter(
          (fix: unknown) =>
            isRecord(fix) && fix._tag === "reclaim_workspace_export",
        ),
      };
      expect(reviewedOnlyExport.fixes).toEqual([
        {
          _tag: "reclaim_workspace_export",
          workspaceId: ws.workspaceId,
          id: exportId,
        },
      ]);
      writeFileSync(planFile, JSON.stringify(reviewedOnlyExport));
      try {
        const applied = await invoke(env, "--apply", "--plan", planFile);
        expect(applied).toEqual({
          code: 0,
          receipt: {
            fixes: [
              {
                _tag: "reclaim_workspace_export",
                workspaceId: ws.workspaceId,
                id: exportId,
                status: "deferred",
                reason: "existing_object",
              },
            ],
            deferred: [
              {
                workspaceId: ws.workspaceId,
                id: exportId,
                reason: "existing_object",
              },
            ],
            unrecoverable: [],
          },
        });
        const [row] =
          await admin`select status, attempt, lease_token, error_code from public.workspace_exports where id = ${exportId}::uuid`;
        expect(row).toEqual({
          status: "exporting",
          attempt: 1,
          lease_token: 1,
          error_code: null,
        });
        const workerDb = createRlsDb({
          connectionString: databaseUrl(WORKER_RUNTIME_URL, name),
        });
        try {
          await runExportExpirySweep(workerDb, store);
        } finally {
          await workerDb.close();
        }
        const kept = await store.getObject("workspace-exports", nextAttemptKey);
        expect(kept.ok).toBe(true);
        if (kept.ok) {
          expect(Buffer.from(kept.value.bytes).equals(preservedBytes)).toBe(
            true,
          );
        }
      } finally {
        rmSync(planFile, { force: true });
      }
    });
  });
}, 30000);

test("apply deletes an approved aged export orphan before reclaiming the colliding export to ready", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const ws = await seedWorkspace(admin);
    const exportId = randomUUID();
    await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
      values (${exportId},${ws.workspaceId},${ws.owner},'exporting',1,1,now()-interval '30 minutes','pitr-aged-orphan',now()-interval '26 hours')`;
    await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
      values (${ws.workspaceId},${ws.owner},'workspace.export_requested','workspace_export',${exportId})`;
    const store = createMemoryArtefactObjectStore();
    const now = Date.now();
    const nextAttemptKey = `${ws.workspaceId}/exports/${exportId}/2.zip`;
    const staleBytes = Buffer.from("aged-orphan-25h-old", "utf8");
    store.setRawObject(
      "workspace-exports",
      nextAttemptKey,
      staleBytes,
      "application/zip",
      now - 25 * 3_600_000,
    );
    const options = parseRestoreOptions([]);
    const plan = await planRestoreDrill(admin, store, options, now);
    expect(plan.fixes).toEqual([
      {
        _tag: "reclaim_workspace_export",
        workspaceId: ws.workspaceId,
        id: exportId,
      },
      {
        _tag: "delete_orphan",
        workspaceId: ws.workspaceId,
        id: "workspace-exports/" + nextAttemptKey,
      },
    ]);
    const db = createRlsDb({
      connectionString: databaseUrl(WORKER_RUNTIME_URL, name),
    });
    try {
      const receipt = await applyRestorePlan(plan, {
        db,
        objectStore: store,
        scope: options.scope,
        resolveScanner: () =>
          resolveMalwareScannerFromEnv({ NECH_AV_LOCAL_ONLY: "1" }),
        onlyPlannedExports: true,
      });
      expect(receipt).toEqual({
        fixes: [
          {
            _tag: "delete_orphan",
            workspaceId: ws.workspaceId,
            id: "workspace-exports/" + nextAttemptKey,
            status: "applied",
            outcome: "deleted",
          },
          {
            _tag: "reclaim_workspace_export",
            workspaceId: ws.workspaceId,
            id: exportId,
            status: "applied",
            outcome: "ready",
            exportId,
          },
        ],
        deferred: [],
        unrecoverable: [],
      });
      const [row] =
        await admin`select status, storage_object_key from public.workspace_exports where id = ${exportId}::uuid`;
      expect(row).toEqual({
        status: "ready",
        storage_object_key: nextAttemptKey,
      });
      const rebuilt = await store.getObject(
        "workspace-exports",
        nextAttemptKey,
      );
      expect(rebuilt.ok).toBe(true);
      if (rebuilt.ok) {
        expect(Buffer.from(rebuilt.value.bytes).equals(staleBytes)).toBe(false);
      }
      const second = await planRestoreDrill(admin, store, options, now);
      expect(second).toEqual({ fixes: [], deferred: [], unrecoverable: [] });
    } finally {
      await db.close();
    }
  });
}, 30000);

test("runWorkspaceExport defers without marking failed on pre-existing archive or StorageUnavailable probe so expiry sweep preserves the archive, while cleaning owned ambiguous uploads", async () => {
  await withMigrationDatabase(async (admin, name, files, apply) => {
    for (const file of files) await apply(file);
    const db = createRlsDb({
      connectionString: databaseUrl(WORKER_RUNTIME_URL, name),
    });
    try {
      const wsExisting = await seedWorkspace(admin);
      const exportExistingId = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${exportExistingId},${wsExisting.workspaceId},${wsExisting.owner},'exporting',1,1,now()-interval '30 minutes','existing-present',now()-interval '4 hours')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${wsExisting.workspaceId},${wsExisting.owner},'workspace.export_requested','workspace_export',${exportExistingId})`;
      const existingKey = `${wsExisting.workspaceId}/exports/${exportExistingId}/2.zip`;
      const preservedBytes = Buffer.from("existing-archive-503-test", "utf8");
      const store1 = createMemoryArtefactObjectStore();
      value(
        await store1.putObject({
          bucket: "workspace-exports",
          objectKey: existingKey,
          bytes: preservedBytes,
          contentType: "application/zip",
        }),
      );
      let deletes1 = 0;
      const outcome1 = await runWorkspaceExport(db, {
        ...store1,
        putObject: async () => ({
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "HTTP 503" },
        }),
        deleteObject: async (bucket, key) => {
          deletes1 += 1;
          return store1.deleteObject(bucket, key);
        },
      });
      expect(outcome1).toBe("deferred");
      expect(deletes1).toBe(0);
      await runExportExpirySweep(db, store1);
      const [row1] =
        await admin`select status from public.workspace_exports where id = ${exportExistingId}::uuid`;
      expect(row1?.status).toBe("exporting");
      const kept1 = await store1.getObject("workspace-exports", existingKey);
      expect(kept1.ok).toBe(true);
      if (kept1.ok) {
        expect(Buffer.from(kept1.value.bytes).equals(preservedBytes)).toBe(
          true,
        );
      }

      const wsProbe503 = await seedWorkspace(admin);
      const exportProbe503Id = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${exportProbe503Id},${wsProbe503.workspaceId},${wsProbe503.owner},'exporting',1,1,now()-interval '30 minutes','probe-503',now()-interval '3 hours')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${wsProbe503.workspaceId},${wsProbe503.owner},'workspace.export_requested','workspace_export',${exportProbe503Id})`;
      const probe503Key = `${wsProbe503.workspaceId}/exports/${exportProbe503Id}/2.zip`;
      const storeProbe503 = createMemoryArtefactObjectStore();
      value(
        await storeProbe503.putObject({
          bucket: "workspace-exports",
          objectKey: probe503Key,
          bytes: preservedBytes,
          contentType: "application/zip",
        }),
      );
      let probe503Deletes = 0;
      const outcomeProbe503 = await runWorkspaceExport(db, {
        ...storeProbe503,
        probeObject: async () => ({
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "HTTP 503" },
        }),
        deleteObject: async (bucket, key) => {
          probe503Deletes += 1;
          return storeProbe503.deleteObject(bucket, key);
        },
      });
      expect(outcomeProbe503).toBe("deferred");
      expect(probe503Deletes).toBe(0);
      await runExportExpirySweep(db, storeProbe503);
      const [rowProbe503] =
        await admin`select status from public.workspace_exports where id = ${exportProbe503Id}::uuid`;
      expect(rowProbe503?.status).toBe("exporting");
      const keptProbe503 = await storeProbe503.getObject(
        "workspace-exports",
        probe503Key,
      );
      expect(keptProbe503.ok).toBe(true);
      if (keptProbe503.ok) {
        expect(
          Buffer.from(keptProbe503.value.bytes).equals(preservedBytes),
        ).toBe(true);
      }

      const wsRaceExists = await seedWorkspace(admin);
      const exportRaceExistsId = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${exportRaceExistsId},${wsRaceExists.workspaceId},${wsRaceExists.owner},'exporting',1,1,now()-interval '30 minutes','race-exists',now()-interval '2 hours')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${wsRaceExists.workspaceId},${wsRaceExists.owner},'workspace.export_requested','workspace_export',${exportRaceExistsId})`;
      const raceExistsKey = `${wsRaceExists.workspaceId}/exports/${exportRaceExistsId}/2.zip`;
      const storeRace = createMemoryArtefactObjectStore();
      value(
        await storeRace.putObject({
          bucket: "workspace-exports",
          objectKey: raceExistsKey,
          bytes: preservedBytes,
          contentType: "application/zip",
        }),
      );
      const outcomeRace = await runWorkspaceExport(db, {
        ...storeRace,
        probeObject: async () => ({ ok: true, value: false }),
      });
      expect(outcomeRace).toBe("deferred");
      await runExportExpirySweep(db, storeRace);
      const [rowRace] =
        await admin`select status from public.workspace_exports where id = ${exportRaceExistsId}::uuid`;
      expect(rowRace?.status).toBe("exporting");
      expect(storeRace.hasObject("workspace-exports", raceExistsKey)).toBe(
        true,
      );

      const wsOwned = await seedWorkspace(admin);
      const exportOwnedId = randomUUID();
      await admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,status,attempt,lease_token,lease_expires_at,idempotency_key,created_at)
        values (${exportOwnedId},${wsOwned.workspaceId},${wsOwned.owner},'exporting',1,1,now()-interval '30 minutes','owned-503',now()-interval '1 hour')`;
      await admin`insert into public.audit_events(workspace_id,actor_participant_id,event_type,entity_type,entity_id)
        values (${wsOwned.workspaceId},${wsOwned.owner},'workspace.export_requested','workspace_export',${exportOwnedId})`;
      const ownedKey = `${wsOwned.workspaceId}/exports/${exportOwnedId}/2.zip`;
      const store2 = createMemoryArtefactObjectStore();
      const deletedKeys2: string[] = [];
      const outcome2 = await runWorkspaceExport(db, {
        ...store2,
        putObject: async () => ({
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "HTTP 503" },
        }),
        deleteObject: async (bucket, key) => {
          deletedKeys2.push(key);
          return store2.deleteObject(bucket, key);
        },
      });
      expect(outcome2).toBe("failed");
      expect(deletedKeys2).toEqual([ownedKey]);
    } finally {
      await db.close();
    }
  });
}, 30000);
