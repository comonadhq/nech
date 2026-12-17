import {
  createComplianceWorkerTransaction,
  completeWorkspaceExportInTx,
  finalizeWorkspaceDeletionInTx,
  listDueWorkspaceDeletionsInTx,
  markWorkspaceStoragePurgedInTx,
} from "@nech/db";
import { parseWorkerDatabaseEnv } from "../src/delivery";
import { isRecord } from "@nech/runtime";

import {
  runExportExpirySweep,
  runRetentionSweep,
  runWorkspaceDeletionSweep,
} from "@nech/runtime";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "bun:test";
import {
  createMemoryArtefactObjectStore,
  createWorkerDb,
  runWorkspaceExport,
} from "@nech/runtime";
import { readDeterministicZip, EXPORT_ENTITIES } from "@nech/domain";
import {
  fixture,
  first,
  must,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";

test("[control:b23-export-worker] late upload removes only the stale attempt", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    try {
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('race')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      const deleted: string[] = [];
      const result = await runWorkspaceExport(db, {
        ...storage,
        putObject: async (input) => {
          await f.post();
          await f.admin`update public.workspace_exports set lease_expires_at=now()-interval '1 second' where id=${id}`;
          expect(await runWorkspaceExport(db, storage)).toBe("ready");
          return storage.putObject(input);
        },
        deleteObject: async (bucket, key) => {
          deleted.push(key);
          return storage.deleteObject(bucket, key);
        },
      });
      expect(result).toBe("stale");
      const prefix = f.ws + "/exports/" + id + "/";
      expect(deleted).toEqual([prefix + "1.zip"]);
      expect(storage.listKeys("workspace-exports")).toEqual([prefix + "2.zip"]);
      const { bytes } = must(
        await storage.getObject("workspace-exports", prefix + "2.zip"),
      );
      const row = first(
        await f.admin`select status,storage_object_key,sha256 from public.workspace_exports where id=${id}`,
      );
      expect(row).toEqual({
        status: "ready",
        storage_object_key: prefix + "2.zip",
        sha256: createHash("sha256").update(bytes).digest("hex"),
      });
      const archive = must(readDeterministicZip(bytes));
      expect(archive.map((entry) => entry.path).sort()).toEqual(
        [
          ...EXPORT_ENTITIES.map((entity) => "data/" + entity + ".jsonl"),
          "manifest.json",
        ].sort(),
      );
    } finally {
      await db.close();
    }
  }));

test("[control:b23-retention-worker] resume a claimed deletion after a lost delete reply and purge due metadata", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const id = crypto.randomUUID(),
      version = crypto.randomUUID(),
      key = [f.ws, id, version].join("/");
    try {
      const source = await f.post();
      await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values(${id},${f.ws},${f.conv},${f.owner},'Proof',1,${source.id})`;
      await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash) values(${version},${f.ws},${f.conv},${id},1,${f.owner},'proof.txt','text/plain','text/plain',1,repeat('a',64),'artefacts',${key},'clean',now(),${crypto.randomUUID()},repeat('b',64))`;
      await f.admin`update public.usage_storage set used_bytes=1 where workspace_id=${f.ws}`;
      await f.admin`update public.artefacts set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id=${id}`;
      const msg = await f.post();
      await f.tenant(
        (tx) =>
          tx`select outcome from private.delete_message_in_tx(${f.conv},${msg.id})`,
      );
      await f.admin`update public.messages set deleted_at=now()-interval '31 days' where id=${msg.id}`;
      await f.admin`insert into private.ai_usage_events(workspace_id,actor_participant_id,operation,prompt_id,prompt_version,prompt_sha256,provider,model,status,fallback_used,latency_ms,created_memory_ids,idempotency_key_sha256,payload_hash,created_at) values(${f.ws},${f.owner},'memory.extract_candidates','memory.extract_candidates',1,repeat('a',64),'test','test','ok',false,0,'{}'::uuid[],repeat('1',64),repeat('a',64),now()-interval '91 days')`;
      storage.setRawObject("artefacts", key, new Uint8Array([9]));
      await expect(
        runRetentionSweep(db, {
          ...storage,
          deleteObject: async (bucket, path) => {
            const result = await storage.deleteObject(bucket, path);
            if (path === key) throw new Error("lost delete reply");
            return result;
          },
        }),
      ).rejects.toThrow("lost delete reply");
      expect(
        first(
          await f.admin`select purge_claimed_at is not null as claimed, storage_deleted_at is null as pending from public.artefact_versions where id=${version}`,
        ),
      ).toEqual({ claimed: true, pending: true });
      await runRetentionSweep(db, storage);
      expect(
        first(
          await f.admin`select storage_deleted_at is not null as deleted from public.artefact_versions where id=${version}`,
        ),
      ).toEqual({ deleted: true });
      expect(
        first(
          await f.admin`select metadata_purged_at is not null as purged from public.messages where id=${msg.id}`,
        ),
      ).toEqual({ purged: true });
      expect(
        await f.admin`select id from private.ai_usage_events where workspace_id=${f.ws}`,
      ).toHaveLength(0);
    } finally {
      await db.close();
    }
  }));

test("lost completion reply preserves the committed ZIP through failure and completion replay", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const transact = createComplianceWorkerTransaction(db);
    const receipts: string[] = [];
    const deletes: string[] = [];
    try {
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('lost-reply')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      const result = await runWorkspaceExport(
        db,
        {
          ...storage,
          deleteObject: async (bucket, key) => {
            deletes.push(key);
            return storage.deleteObject(bucket, key);
          },
        },
        {
          transaction: async (action) => {
            const committed = await transact(action);
            if (
              isRecord(committed) &&
              (committed.outcome === "ready" ||
                committed.outcome === "already_published")
            ) {
              receipts.push(committed.outcome);
              if (committed.outcome === "ready")
                throw new Error("lost completion reply");
            }
            return committed;
          },
        },
      );
      expect(result).toBe("already_published");
      expect(receipts).toEqual(["ready", "already_published"]);
      const key = f.ws + "/exports/" + id + "/1.zip";
      const { bytes } = must(await storage.getObject("workspace-exports", key));
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const row = first(
        await f.admin`select status,sha256,storage_object_key,manifest_sha256 from public.workspace_exports where id=${id}`,
      );
      expect(row).toMatchObject({
        status: "ready",
        sha256,
        storage_object_key: key,
      });
      expect(
        (
          await transact((tx) =>
            completeWorkspaceExportInTx(tx, {
              exportId: id,
              leaseToken: 1,
              sha256,
              manifestSha256: row.manifest_sha256,
              sizeBytes: bytes.length,
              binaryBytes: 0,
              binariesTruncated: false,
            }),
          )
        ).outcome,
      ).toBe("already_published");
      expect(deletes).toEqual([]);
    } finally {
      await db.close();
    }
  }));

test("archive cap fails the attempt and expiry removes every orphan under its prefix", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    try {
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('cap')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      expect(
        await runWorkspaceExport(db, storage, { maxArchiveBytes: 100 }),
      ).toBe("failed");
      expect(
        first(
          await f.admin`select status,error_code from public.workspace_exports where id=${id}`,
        ),
      ).toEqual({ status: "failed", error_code: "archive_too_large" });
      const prefix = f.ws + "/exports/" + id + "/";
      for (const file of ["1.zip", "2.zip", "nested/orphan"])
        storage.setRawObject(
          "workspace-exports",
          prefix + file,
          new Uint8Array([1]),
        );
      storage.setRawObject(
        "workspace-exports",
        f.ws + "/exports/other/1.zip",
        new Uint8Array([2]),
      );
      await runExportExpirySweep(db, storage);
      expect(storage.listKeys("workspace-exports")).toEqual([
        f.ws + "/exports/other/1.zip",
      ]);
      expect(
        first(
          await f.admin`select blob_deleted_at is not null as swept from public.workspace_exports where id=${id}`,
        ),
      ).toEqual({ swept: true });
    } finally {
      await db.close();
    }
  }));

test("the first binary beyond 100 MiB truncates all later versions in ID order", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    try {
      const sizes = [104857599, 2, 1];
      const versions = sizes.map(() => crypto.randomUUID()).sort();
      const expected = [];
      const source = await f.post();
      for (const [i, version] of versions.entries()) {
        const id = crypto.randomUUID(),
          key = [f.ws, id, version].join("/"),
          size = sizes[i];
        if (size === undefined) throw new Error("missing fixture size");
        const bytes = new Uint8Array(size);
        const sha = createHash("sha256").update(bytes).digest("hex");
        if (i === 0) storage.setRawObject("artefacts", key, bytes);
        await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values(${id},${f.ws},${f.conv},${f.owner},'Document',1,${source.id})`;
        await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash) values(${version},${f.ws},${f.conv},${id},1,${f.owner},'proof.txt','text/plain','text/plain',${size},${sha},'artefacts',${key},'clean',now(),${crypto.randomUUID()},repeat('b',64))`;
        expected.push({
          artefactId: id,
          versionId: version,
          sizeBytes: size,
          sha256: sha,
          filename: "proof.txt",
          truncated: i > 0,
        });
      }
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('prefix')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      expect(await runWorkspaceExport(db, storage)).toBe("ready");
      const zip = must(
        await storage.getObject(
          "workspace-exports",
          f.ws + "/exports/" + id + "/1.zip",
        ),
      ).bytes;
      const files = must(
        readDeterministicZip(zip, {
          maxTotalUncompressedBytes: 268435456,
          maxEntries: 65535,
        }),
      );
      const manifest = files.find((file) => file.path === "manifest.json");
      if (manifest === undefined) throw new Error("missing manifest");
      expect(
        JSON.parse(Buffer.from(manifest.bytes).toString()).artefacts,
      ).toEqual(expected);
      expect(
        files
          .filter((file) => file.path.startsWith("artefacts/"))
          .map((file) => file.bytes.length),
      ).toEqual([104857599]);
    } finally {
      await db.close();
    }
  }));

test("worker startup rejects an out-of-region origin", () => {
  const worker = new URL("../src/index.ts", import.meta.url);
  const proc = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      "await import(" + JSON.stringify(worker.href) + ")",
    ],
    {
      env: {
        ...process.env,
        NECH_RESIDENCY_ENFORCE: "true",
        SUPABASE_URL: "https://us-west-1.supabase.co",
      },
    },
  );
  expect(proc.exitCode).toBe(1);
  expect(proc.stderr.toString()).toContain(
    "SUPABASE_URL: region_outside_allow_list",
  );
});

test("direct task entrypoints and parseWorkerDatabaseEnv reject out-of-region origins", () => {
  for (const entry of [
    "../src/compliance.ts",
    "../src/handoffs.ts",
    "../src/delivery.ts",
  ]) {
    const target = new URL(entry, import.meta.url);
    const proc = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        "await import(" + JSON.stringify(target.href) + ")",
      ],
      {
        env: {
          ...process.env,
          NECH_RESIDENCY_ENFORCE: "true",
          WORKER_DATABASE_URL:
            "postgresql://worker:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
        },
      },
    );
    expect(proc.exitCode).toBe(1);
    expect(proc.stderr.toString()).toContain(
      "WORKER_DATABASE_URL: region_outside_allow_list",
    );
  }
  expect(() =>
    parseWorkerDatabaseEnv({
      NECH_RESIDENCY_ENFORCE: "true",
      WORKER_DATABASE_URL:
        "postgresql://worker:secret@aws-0-us-east-1.pooler.supabase.com:5432/postgres",
    }),
  ).toThrow("WORKER_DATABASE_URL: region_outside_allow_list");
});

test("workspace export paginates beyond the 500-row SQL artefact page cap", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    try {
      const source = await f.post();
      const artefactId = crypto.randomUUID();
      const payload = new Uint8Array([42]);
      const sha = createHash("sha256").update(payload).digest("hex");
      await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values(${artefactId},${f.ws},${f.conv},${f.owner},'Batch',501,${source.id})`;
      const versions = Array.from({ length: 501 }, () => crypto.randomUUID());
      for (const version of versions) {
        storage.setRawObject(
          "artefacts",
          [f.ws, artefactId, version].join("/"),
          payload,
        );
      }
      await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash)
        select v.id, ${f.ws}, ${f.conv}, ${artefactId}, v.ord, ${f.owner}, 'part.bin', 'application/octet-stream', 'application/octet-stream', 1, ${sha}, 'artefacts', ${f.ws} || '/' || ${artefactId} || '/' || v.id::text, 'clean', now(), v.id::text, repeat('b', 64)
        from unnest(${versions}::uuid[]) with ordinality as v(id, ord)`;
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('artefact-page-501')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      expect(await runWorkspaceExport(db, storage)).toBe("ready");
      const zip = must(
        await storage.getObject(
          "workspace-exports",
          f.ws + "/exports/" + id + "/1.zip",
        ),
      ).bytes;
      const files = must(
        readDeterministicZip(zip, {
          maxTotalUncompressedBytes: 268435456,
          maxEntries: 65535,
        }),
      );
      const manifest = files.find((file) => file.path === "manifest.json");
      if (manifest === undefined) throw new Error("missing manifest");
      expect(
        JSON.parse(Buffer.from(manifest.bytes).toString()).artefacts,
      ).toHaveLength(501);
      expect(
        files.filter((file) => file.path.startsWith("artefacts/")),
      ).toHaveLength(501);
    } finally {
      await db.close();
    }
  }));

test("workspace export aborts before fetching further JSONL pages when UTF-8 bytes exceed the archive budget", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const transact = createComplianceWorkerTransaction(db);
    let messagePages = 0;
    try {
      await f.admin`insert into public.messages(workspace_id,conversation_id,sequence,sender_participant_id,kind,blocks,idempotency_key,payload_hash)
        select ${f.ws}, ${f.conv}, 100 + g, ${f.owner}, 'message', jsonb_build_array(jsonb_build_object('type', 'text', 'text', repeat('x', 80))), 'cap-page-' || g::text, repeat('c', 64)
        from generate_series(1, 1001) g`;
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('jsonl-budget-stop')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      const outcome = await runWorkspaceExport(db, storage, {
        maxArchiveBytes: 50_000,
        transaction: async (action) => {
          const result = await transact(action);
          if (
            Array.isArray(result) &&
            result.some(
              (row) =>
                isRecord(row) &&
                isRecord(row.rowJson) &&
                typeof row.rowJson.kind === "string" &&
                Array.isArray(row.rowJson.blocks),
            )
          ) {
            messagePages += 1;
          }
          return result;
        },
      });
      expect(outcome).toBe("failed");
      expect(messagePages).toBe(1);
      expect(
        first(
          await f.admin`select status,error_code from public.workspace_exports where id=${id}`,
        ),
      ).toEqual({ status: "failed", error_code: "archive_too_large" });
    } finally {
      await db.close();
    }
  }));

test("workspace deletion waits for active workspace exports and fences late completion without orphan archives", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const transact = createComplianceWorkerTransaction(db);
    try {
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('deletion-race')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      expect(
        first(
          await f.tenant(
            (tx) =>
              tx`select outcome from private.request_workspace_deletion_in_tx()`,
          ),
        ).outcome,
      ).toBe("scheduled");
      let sawDueListing = true;
      let markDuringLease = "";
      let finalizeDuringLease = "";
      const outcome = await runWorkspaceExport(db, {
        ...storage,
        putObject: async (input) => {
          await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
          const due = await transact((tx) =>
            listDueWorkspaceDeletionsInTx(tx, { limit: 100 }),
          );
          sawDueListing = due.some((row) => row.workspaceId === f.ws);
          markDuringLease = (
            await transact((tx) =>
              markWorkspaceStoragePurgedInTx(tx, { workspaceId: f.ws }),
            )
          ).outcome;
          finalizeDuringLease = (
            await transact((tx) =>
              finalizeWorkspaceDeletionInTx(tx, { workspaceId: f.ws }),
            )
          ).outcome;
          return storage.putObject(input);
        },
      });
      expect(sawDueListing).toBe(false);
      expect(markDuringLease).toBe("busy");
      expect(finalizeDuringLease).toBe("busy");
      expect(outcome).toBe("stale");
      expect(storage.listKeys("workspace-exports")).toEqual([]);
      expect(
        first(
          await f.admin`select status,error_code from public.workspace_exports where id=${id}`,
        ),
      ).toEqual({ status: "failed", error_code: "deletion_due" });
      await runWorkspaceDeletionSweep(db, storage);
      expect(
        await f.admin`select id from public.workspaces where id=${f.ws}`,
      ).toHaveLength(0);
      expect(storage.listKeys("workspace-exports")).toEqual([]);
    } finally {
      await db.close();
    }
  }));

test("workspace export tasks allow 600-second runs and renew the export lease during long exports", () =>
  fixture(async (f) => {
    const source = readFileSync(
      new URL("../src/compliance.ts", import.meta.url),
      "utf8",
    );
    expect(source).toContain(
      "WORKSPACE_EXPORT_TASK_MAX_DURATION_SECONDS = 600",
    );
    expect(source).not.toMatch(
      /export-workspace[\s\S]{0,80}maxDuration:\s*60\b/,
    );
    expect(source).not.toMatch(
      /sweep-workspace-exports[\s\S]{0,120}maxDuration:\s*60\b/,
    );
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const transact = createComplianceWorkerTransaction(db);
    let clock = 1_000_000;
    let renewals = 0;
    try {
      const { export_id: id } = first(
        await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('lease-renew')`,
        ),
      );
      await f.admin`update public.workspace_exports set created_at='-infinity' where id=${id}`;
      const outcome = await runWorkspaceExport(db, storage, {
        leaseSeconds: 60,
        nowMs: () => clock,
        transaction: async (action) => {
          const result = await transact(action);
          if (isRecord(result) && result.outcome === "renewed") {
            renewals += 1;
          } else {
            clock += 20_000;
          }
          return result;
        },
      });
      expect(outcome).toBe("ready");
      expect(renewals).toBeGreaterThan(0);
      const stale = first(
        await f.worker(
          "",
          (tx) =>
            tx`select outcome from private.renew_workspace_export_lease_in_tx(${id},1,60)`,
        ),
      );
      expect(stale.outcome).toBe("stale");
    } finally {
      await db.close();
    }
  }));

test("workspace deletion sweep continues to later due workspaces when an earlier workspace fails", () =>
  fixture(async (firstWs) =>
    fixture(async (secondWs) => {
      const db = createWorkerDb(WORKER_RUNTIME_URL);
      const storage = createMemoryArtefactObjectStore();
      try {
        for (const ws of [firstWs, secondWs]) {
          expect(
            first(
              await ws.tenant(
                (tx) =>
                  tx`select outcome from private.request_workspace_deletion_in_tx()`,
              ),
            ).outcome,
          ).toBe("scheduled");
        }
        await firstWs.admin`update public.workspaces set deletion_scheduled_at=now()-interval '9 days',deletion_due_at=now()-interval '2 days' where id=${firstWs.ws}`;
        await secondWs.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${secondWs.ws}`;
        storage.setRawObject(
          "artefacts",
          secondWs.ws + "/doc/v1",
          new Uint8Array([7]),
        );
        await expect(
          runWorkspaceDeletionSweep(db, {
            ...storage,
            listObjects: async (bucket, prefix, options) => {
              if (prefix.startsWith(firstWs.ws)) {
                return {
                  ok: false,
                  error: {
                    _tag: "StorageUnavailable",
                    reason: "first workspace storage failure",
                  },
                };
              }
              return storage.listObjects(bucket, prefix, options);
            },
          }),
        ).rejects.toThrow();
        expect(
          await firstWs.admin`select id from public.workspaces where id=${firstWs.ws}`,
        ).toHaveLength(1);
        expect(
          await secondWs.admin`select id from public.workspaces where id=${secondWs.ws}`,
        ).toHaveLength(0);
        expect(storage.listKeys("artefacts")).toEqual([]);
      } finally {
        await db.close();
      }
    }),
  ));

test("retention sweep continues to later blobs, message purges, and AI usage purges when one blob fails", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const source = await f.post();
    const versions = [crypto.randomUUID(), crypto.randomUUID()].sort();
    const firstVer = versions[0];
    const secondVer = versions[1];
    if (firstVer === undefined || secondVer === undefined)
      throw new Error("missing version ids");
    const firstArt = crypto.randomUUID();
    const secondArt = crypto.randomUUID();
    const firstKey = [f.ws, firstArt, firstVer].join("/");
    const secondKey = [f.ws, secondArt, secondVer].join("/");
    try {
      for (const item of [
        { art: firstArt, ver: firstVer, key: firstKey },
        { art: secondArt, ver: secondVer, key: secondKey },
      ]) {
        await f.admin`insert into public.artefacts(id,workspace_id,conversation_id,created_by_participant_id,title,latest_version_number,source_message_id) values(${item.art},${f.ws},${f.conv},${f.owner},'Retention',1,${source.id})`;
        await f.admin`insert into public.artefact_versions(id,workspace_id,conversation_id,artefact_id,version_number,uploaded_by_participant_id,filename,declared_mime_type,detected_mime_type,size_bytes,sha256,storage_bucket,storage_object_key,scan_status,scanned_at,idempotency_key,payload_hash) values(${item.ver},${f.ws},${f.conv},${item.art},1,${f.owner},'doc.txt','text/plain','text/plain',1,repeat('a',64),'artefacts',${item.key},'clean',now(),${crypto.randomUUID()},repeat('b',64))`;
        await f.admin`update public.artefacts set revoked_at=now()-interval '31 days',revoked_by_participant_id=${f.owner} where id=${item.art}`;
        storage.setRawObject("artefacts", item.key, new Uint8Array([1]));
      }
      await f.admin`update public.usage_storage set used_bytes=2 where workspace_id=${f.ws}`;
      const msg = await f.post();
      await f.tenant(
        (tx) =>
          tx`select outcome from private.delete_message_in_tx(${f.conv},${msg.id})`,
      );
      await f.admin`update public.messages set deleted_at=now()-interval '31 days' where id=${msg.id}`;
      await f.admin`insert into private.ai_usage_events(workspace_id,actor_participant_id,operation,prompt_id,prompt_version,prompt_sha256,provider,model,status,fallback_used,latency_ms,created_memory_ids,idempotency_key_sha256,payload_hash,created_at) values(${f.ws},${f.owner},'memory.extract_candidates','memory.extract_candidates',1,repeat('a',64),'test','test','ok',false,0,'{}'::uuid[],repeat('8',64),repeat('a',64),now()-interval '91 days')`;
      await expect(
        runRetentionSweep(db, {
          ...storage,
          deleteObject: async (bucket, key) => {
            if (key === firstKey) {
              return {
                ok: false,
                error: {
                  _tag: "StorageUnavailable",
                  reason: "first blob delete failed",
                },
              };
            }
            return storage.deleteObject(bucket, key);
          },
        }),
      ).rejects.toThrow("StorageUnavailable");
      expect(
        first(
          await f.admin`select purge_claimed_at is not null as claimed, storage_deleted_at is null as pending from public.artefact_versions where id=${firstVer}`,
        ),
      ).toEqual({ claimed: true, pending: true });
      expect(
        first(
          await f.admin`select storage_deleted_at is not null as deleted from public.artefact_versions where id=${secondVer}`,
        ),
      ).toEqual({ deleted: true });
      expect(
        first(
          await f.admin`select metadata_purged_at is not null as purged from public.messages where id=${msg.id}`,
        ),
      ).toEqual({ purged: true });
      expect(
        await f.admin`select id from private.ai_usage_events where workspace_id=${f.ws}`,
      ).toHaveLength(0);
    } finally {
      await db.close();
    }
  }));

test("export expiry sweep continues to later expired exports when an earlier export fails", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    try {
      const firstId = crypto.randomUUID();
      const secondId = crypto.randomUUID();
      await f.admin`insert into public.workspace_exports(id,workspace_id,requested_by_participant_id,idempotency_key,status,error_code,updated_at)
        values
          (${firstId},${f.ws},${f.owner},'expiry-fail-1','failed','internal_error',now()-interval '2 hours'),
          (${secondId},${f.ws},${f.owner},'expiry-fail-2','failed','internal_error',now()-interval '1 hour')`;
      const firstPrefix = f.ws + "/exports/" + firstId + "/";
      const secondPrefix = f.ws + "/exports/" + secondId + "/";
      storage.setRawObject(
        "workspace-exports",
        firstPrefix + "1.zip",
        new Uint8Array([1]),
      );
      storage.setRawObject(
        "workspace-exports",
        secondPrefix + "1.zip",
        new Uint8Array([2]),
      );
      await expect(
        runExportExpirySweep(db, {
          ...storage,
          listObjects: async (bucket, prefix, options) => {
            if (prefix.startsWith(f.ws + "/exports/" + firstId)) {
              return {
                ok: false,
                error: {
                  _tag: "StorageUnavailable",
                  reason: "first export expiry list failed",
                },
              };
            }
            return storage.listObjects(bucket, prefix, options);
          },
        }),
      ).rejects.toThrow("StorageUnavailable");
      expect(
        first(
          await f.admin`select blob_deleted_at is null as pending from public.workspace_exports where id=${firstId}`,
        ),
      ).toEqual({ pending: true });
      expect(
        first(
          await f.admin`select blob_deleted_at is not null as swept from public.workspace_exports where id=${secondId}`,
        ),
      ).toEqual({ swept: true });
      expect(storage.listKeys("workspace-exports")).toEqual([
        firstPrefix + "1.zip",
      ]);
    } finally {
      await db.close();
    }
  }));
