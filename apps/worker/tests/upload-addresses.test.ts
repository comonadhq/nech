import { randomUUID } from "node:crypto";
import { expect, test } from "bun:test";
import {
  createMemoryArtefactObjectStore,
  createWorkerDb,
  runRetentionSweep,
  runWorkspaceExport,
} from "@nech/runtime";
import {
  fixture,
  hash,
  type Fixture,
} from "../../../packages/db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../../packages/db/tests/test-env";

async function endedAddress(f: Fixture, hoursAgo: number) {
  const [id, artefact, version] = [randomUUID(), randomUUID(), randomUUID()];
  await f.admin`insert into private.upload_addresses
    (id, workspace_id, conversation_id, owner_participant_id, principal_kind, token_hash, artefact_id, title, filename, declared_mime_type, try_count, try_version_ids, created_at, expires_at)
    values (${id}, ${f.ws}, ${f.conv}, ${f.owner}, 'human', ${hash()}, ${artefact}, 'Plan', 'plan.png', 'image/png', 1, ${[version]},
      now() - make_interval(hours => ${hoursAgo}, mins => 15), now() - make_interval(hours => ${hoursAgo}))`;
  return { id, key: `${f.ws}/${artefact}/${version}` };
}

test("[control:upload-address-sweep] the worker deletes the bytes that no file owns, and one bad address stops no other", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const left = async () =>
      (
        await f.admin`select id from private.upload_addresses where workspace_id = ${f.ws}`
      ).map((row) => String(row.id));
    try {
      const old = await Promise.all([
        endedAddress(f, 26),
        endedAddress(f, 27),
        endedAddress(f, 28),
      ]);
      const recent = await endedAddress(f, 24);
      for (const { key } of [...old, recent])
        storage.setRawObject("artefacts", key, new Uint8Array([9]));
      const [bad] = [...old].sort((a, b) => a.id.localeCompare(b.id));
      if (bad === undefined) throw new Error("expected an address");
      await expect(
        runRetentionSweep(db, {
          ...storage,
          deleteObject: async (bucket, key) => {
            const result = await storage.deleteObject(bucket, key);
            if (key === bad.key) throw new Error("lost delete reply");
            return result;
          },
        }),
      ).rejects.toThrow("lost delete reply");
      expect((await left()).sort()).toEqual([bad.id, recent.id].sort());
      expect(storage.listKeys("artefacts")).toEqual([recent.key]);
      await runRetentionSweep(db, storage);
      expect(await left()).toEqual([recent.id]);
      expect(storage.listKeys("artefacts")).toEqual([recent.key]);
    } finally {
      await f.admin`delete from private.upload_addresses where workspace_id = ${f.ws}`;
      await db.close();
    }
  }));

test("[control:upload-address-sweep-time] each delete has a time limit, so one store that hangs does not stop the cleaning", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const limits: (number | undefined)[] = [];
    try {
      await endedAddress(f, 26);
      await runRetentionSweep(db, {
        ...storage,
        deleteObject: async (bucket, key, options) => {
          if (key.startsWith(f.ws)) limits.push(options?.timeoutMs);
          return storage.deleteObject(bucket, key);
        },
      });
      expect(limits).toEqual([5_000]);
    } finally {
      await f.admin`delete from private.upload_addresses where workspace_id = ${f.ws}`;
      await db.close();
    }
  }));

test("[control:export-space] an export stores nothing when the space is over, and one Workspace cannot hold more than one full archive", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const ask = async (key: string) => {
      const [made] = await f.tenant(
        (tx) =>
          tx<
            { export_id: string }[]
          >`select export_id from private.create_workspace_export_in_tx(${key})`,
      );
      const id = made?.export_id ?? "";
      await f.admin`update public.workspace_exports set created_at = '-infinity' where id = ${id}`;
      return async () => {
        const [row] =
          await f.admin`select status, error_code from public.workspace_exports where id = ${id}`;
        return { ...row };
      };
    };
    const failed = (reason: string) => ({
      status: "failed",
      error_code: reason,
    });
    try {
      const first = await ask("first");
      expect(
        await runWorkspaceExport(db, storage, { bytesInAllWorkspaces: 1 }),
      ).toBe("failed");
      expect(await first()).toEqual(failed("no_space"));
      expect(storage.listKeys("workspace-exports")).toEqual([]);

      const second = await ask("second");
      expect(
        await runWorkspaceExport(db, storage, {
          bytesInAllWorkspaces: Number.MAX_SAFE_INTEGER,
        }),
      ).toBe("ready");
      expect(await second()).toMatchObject({ status: "ready" });
      await f.admin`update public.workspace_exports set size_bytes = 268435456 where workspace_id = ${f.ws} and status = 'ready'`;
      const late = await ask("late");
      const [row] =
        await f.admin`select private.stored_bytes_of_all_workspaces()::float8 as stored`;
      const stored = Number(row?.stored);
      await f.admin`update public.workspace_exports set size_bytes = 22 where workspace_id = ${f.ws} and status = 'ready'`;
      expect(
        await runWorkspaceExport(
          db,
          {
            ...storage,
            putObject: async (input) => {
              await f.admin`update public.workspace_exports set size_bytes = 200000000 where workspace_id = ${f.ws} and status = 'ready'`;
              return storage.putObject(input);
            },
          },
          { bytesInAllWorkspaces: stored - 200_000_000 },
        ),
      ).toBe("failed");
      expect(await late()).toEqual(failed("no_space"));
      expect(storage.listKeys("workspace-exports")).toHaveLength(1);
      await f.admin`update public.workspace_exports set size_bytes = 268435456 where workspace_id = ${f.ws} and status = 'ready'`;
      const third = await ask("third");
      expect(
        await runWorkspaceExport(db, storage, {
          bytesInAllWorkspaces: Number.MAX_SAFE_INTEGER,
        }),
      ).toBe("failed");
      expect(await third()).toEqual(failed("older_export_takes_space"));
      expect(storage.listKeys("workspace-exports")).toHaveLength(1);
    } finally {
      await f.admin`update public.workspace_exports set status = 'expired', blob_deleted_at = now() where workspace_id = ${f.ws} and status = 'ready'`;
      await db.close();
    }
  }));

test(
  "[control:export-cause] an export whose line to the database breaks at the check of the space does not say that Nech is full",
  () =>
    fixture(async (f) => {
      const db = createWorkerDb(WORKER_RUNTIME_URL);
      const release = Promise.withResolvers<void>();
      const held = Promise.withResolvers<void>();
      const holder = f.admin.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(9251, 0)`;
        held.resolve();
        await release.promise;
      });
      try {
        await held.promise;
        const [made] = await f.tenant(
          (tx) =>
            tx<
              { export_id: string }[]
            >`select export_id from private.create_workspace_export_in_tx('cause')`,
        );
        const id = made?.export_id ?? "";
        await f.admin`update public.workspace_exports set created_at = '-infinity' where id = ${id}`;
        const run = runWorkspaceExport(db, createMemoryArtefactObjectStore(), {
          bytesInAllWorkspaces: Number.MAX_SAFE_INTEGER,
        });
        let ended = 0;
        for (let turn = 0; turn < 1_000 && ended === 0; turn += 1) {
          await Bun.sleep(50);
          ended = (
            await f.admin`select pg_terminate_backend(pid) from pg_stat_activity
            where query like '%check_storage_limit_in_tx%' and usename = 'nech_worker_runtime'
              and cardinality(pg_blocking_pids(pid)) > 0`
          ).length;
        }
        expect(ended).toBe(1);
        release.resolve();
        expect(await run).toBe("failed");
        const [row] =
          await f.admin`select status, error_code from public.workspace_exports where id = ${id}`;
        expect({ ...row }).toEqual({
          status: "failed",
          error_code: "storage_unavailable",
        });
      } finally {
        release.resolve();
        await holder;
        await db.close();
      }
    }),
  30_000,
);
