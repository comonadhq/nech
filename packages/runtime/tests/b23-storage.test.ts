import { must } from "../../db/tests/b17-schema-counts.test";
import { readLocalSupabaseStorageEnv } from "../../db/tests/test-env";
import {
  createSupabaseArtefactObjectStore,
  parseConfiguredStorageOrigin,
} from "../src";
import { fixture } from "../../db/tests/b17-schema-counts.test";
import { WORKER_RUNTIME_URL } from "../../db/tests/test-env";
import { createWorkerDb, runWorkspaceDeletionSweep } from "../src";
import { expect, test } from "bun:test";
import { parseWorkspaceId } from "@nech/auth";
import { Effect } from "effect";
import {
  ComplianceObjectStore,
  purgeWorkspaceStorage,
} from "@nech/application";
import { createMemoryArtefactObjectStore } from "../src/storage-client";

test("[control:b23-storage-purge] purge pages in both buckets and retain other workspaces", async () => {
  const workspace = parseWorkspaceId("10000000-0000-4000-8000-000000000001");
  if (!workspace.ok) throw new Error("invalid workspace fixture");
  const store = createMemoryArtefactObjectStore();
  for (const bucket of ["artefacts", "workspace-exports"]) {
    for (let index = 0; index < 105; index++) {
      store.setRawObject(
        bucket,
        workspace.value + "/nested/" + index,
        new Uint8Array([index]),
      );
    }
    store.setRawObject(
      bucket,
      workspace.value + "/nested",
      new Uint8Array([2]),
    );
    store.setRawObject(bucket, "other/nested/0", new Uint8Array([7]));
  }
  expect(
    await store.deleteObject("artefacts", workspace.value + "/missing"),
  ).toEqual({ ok: true, value: undefined });
  const purge = purgeWorkspaceStorage(workspace.value).pipe(
    Effect.provideService(ComplianceObjectStore, store),
  );
  expect(await Effect.runPromise(purge)).toBe(212);
  expect(await Effect.runPromise(purge)).toBe(0);
  expect(store.listKeys()).toEqual([
    "artefacts:other/nested/0",
    "workspace-exports:other/nested/0",
  ]);
});

test("[control:b23-deletion-worker] retain both buckets until due and finalize after the storage phase", () =>
  fixture(async (f) => {
    const db = createWorkerDb(WORKER_RUNTIME_URL);
    const storage = createMemoryArtefactObjectStore();
    const key = f.ws + "/data/file";
    const deletes: string[] = [];
    const store = {
      ...storage,
      deleteObject: async (bucket: string, path: string) => {
        if (path === key) deletes.push(bucket);
        return storage.deleteObject(bucket, path);
      },
    };
    try {
      for (const bucket of ["artefacts", "workspace-exports"])
        storage.setRawObject(bucket, key, new Uint8Array([1]));
      await f.tenant(
        (tx) => tx`select * from private.request_workspace_deletion_in_tx()`,
      );
      await runWorkspaceDeletionSweep(db, store);
      expect(deletes).toEqual([]);
      expect(storage.listKeys()).toHaveLength(2);
      await f.admin`update public.workspaces set deletion_scheduled_at=now()-interval '8 days',deletion_due_at=now()-interval '1 day' where id=${f.ws}`;
      await runWorkspaceDeletionSweep(db, store);
      expect(deletes).toEqual(["artefacts", "workspace-exports"]);
      expect(
        await f.admin`select id from public.workspaces where id=${f.ws}`,
      ).toHaveLength(0);
      await runWorkspaceDeletionSweep(db, store);
      expect(deletes).toEqual(["artefacts", "workspace-exports"]);
    } finally {
      await db.close();
    }
  }));

test("the storage HTTP client pages folders and files and accepts a repeated delete", async () => {
  const env = readLocalSupabaseStorageEnv();
  const origin = must(
    parseConfiguredStorageOrigin(env.url, { nodeEnv: "test" }),
  );
  const storage = createSupabaseArtefactObjectStore({
    origin,
    serviceRoleKey: env.serviceRoleKey,
  });
  const prefix = crypto.randomUUID();
  const bucket = "artefacts";
  must(await storage.ensurePrivateBucket(bucket));
  try {
    for (const path of ["nested/a", "nested/b"])
      must(
        await storage.putObject({
          bucket,
          objectKey: prefix + "/" + path,
          bytes: new Uint8Array([1]),
          contentType: "application/octet-stream",
        }),
      );
    const stream = must(
      await storage.openObjectStream(bucket, prefix + "/nested/a", 1),
    );
    expect(new Uint8Array(await new Response(stream).arrayBuffer())).toEqual(
      new Uint8Array([1]),
    );
    expect(
      must(await storage.listObjects(bucket, prefix, { limit: 5, offset: 0 })),
    ).toEqual([{ name: "nested", folder: true }]);
    expect(
      must(
        await storage.listObjects(bucket, prefix + "/nested", {
          limit: 1,
          offset: 1,
        }),
      ),
    ).toEqual([{ name: "b", folder: false }]);
    must(await storage.deleteObject(bucket, prefix + "/nested/b"));
    expect(await storage.deleteObject(bucket, prefix + "/nested/b")).toEqual({
      ok: true,
      value: undefined,
    });
  } finally {
    for (const path of ["nested/a", "nested/b"])
      must(await storage.deleteObject(bucket, prefix + "/" + path));
  }
});
