import * as http from "node:http";
import { must } from "../../db/tests/b17-schema-counts.test";
import { readLocalSupabaseStorageEnv } from "../../db/tests/test-env";
import {
  createSupabaseArtefactObjectStore,
  parseConfiguredStorageOrigin,
} from "../src";
import { openConfiguredStorageStream } from "../src/egress";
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

test("openConfiguredStorageStream clears the header deadline once streaming starts and enforces chunk inactivity and caller abort", async () => {
  const server = http.createServer((req, res) => {
    if (req.url === "/storage/v1/object/steady") {
      res.writeHead(200, { "Content-Length": "4" });
      let index = 0;
      const sendNext = () => {
        if (res.destroyed) return;
        res.write(Buffer.from([index + 1]));
        index += 1;
        if (index === 4) {
          res.end();
        } else {
          setTimeout(sendNext, 35);
        }
      };
      setTimeout(sendNext, 10);
      return;
    }
    if (req.url === "/storage/v1/object/slow-headers") {
      setTimeout(() => {
        if (res.destroyed) return;
        res.writeHead(200, { "Content-Length": "1" });
        res.end(Buffer.from([9]));
      }, 150);
      return;
    }
    if (req.url === "/storage/v1/object/stalled-body") {
      res.writeHead(200, { "Content-Length": "2" });
      res.write(Buffer.from([1]));
      return;
    }
    if (req.url === "/storage/v1/object/backpressure") {
      const chunkSize = 64 * 1024;
      const chunkCount = 128;
      const totalBytes = chunkSize * chunkCount;
      const block = Buffer.alloc(chunkSize, 0x5a);
      res.writeHead(200, { "Content-Length": String(totalBytes) });
      let sent = 0;
      const pump = () => {
        while (sent < chunkCount && !res.destroyed) {
          sent += 1;
          if (!res.write(block)) {
            res.once("drain", pump);
            return;
          }
        }
        if (!res.destroyed) res.end();
      };
      pump();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address === "string")
    throw new Error("missing server port");
  const origin = must(
    parseConfiguredStorageOrigin(`http://127.0.0.1:${address.port}`, {
      nodeEnv: "test",
    }),
  );
  try {
    const steady = must(
      await openConfiguredStorageStream(
        origin,
        "/storage/v1/object/steady",
        {},
        4,
        { totalTimeoutMs: 70, socketTimeoutMs: 120 },
      ),
    );
    expect(new Uint8Array(await new Response(steady).arrayBuffer())).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );

    const slowHeaders = await openConfiguredStorageStream(
      origin,
      "/storage/v1/object/slow-headers",
      {},
      1,
      { totalTimeoutMs: 50, socketTimeoutMs: 120 },
    );
    expect(slowHeaders.ok).toBe(false);

    const stalled = must(
      await openConfiguredStorageStream(
        origin,
        "/storage/v1/object/stalled-body",
        {},
        2,
        { totalTimeoutMs: 120, socketTimeoutMs: 50 },
      ),
    );
    await expect(new Response(stalled).arrayBuffer()).rejects.toThrow(
      "export download interrupted",
    );

    const callerAbort = new AbortController();
    const aborted = must(
      await openConfiguredStorageStream(
        origin,
        "/storage/v1/object/stalled-body",
        {},
        2,
        { totalTimeoutMs: 500, socketTimeoutMs: 500 },
        callerAbort.signal,
      ),
    );
    setTimeout(() => callerAbort.abort(), 25);
    await expect(new Response(aborted).arrayBuffer()).rejects.toThrow(
      "export download interrupted",
    );

    const totalBytes = 64 * 1024 * 128;
    const paused = must(
      await openConfiguredStorageStream(
        origin,
        "/storage/v1/object/backpressure",
        {},
        totalBytes,
        { totalTimeoutMs: 500, socketTimeoutMs: 80 },
      ),
    );
    const reader = paused.getReader();
    const firstChunk = await reader.read();
    expect(firstChunk.done).toBe(false);
    let totalRead = firstChunk.value?.byteLength ?? 0;
    await new Promise((resolve) => setTimeout(resolve, 250));
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      totalRead += next.value.byteLength;
    }
    expect(totalRead).toBe(totalBytes);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
