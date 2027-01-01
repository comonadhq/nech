import { randomUUID } from "node:crypto";
import * as http from "node:http";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  ARTEFACT_BUCKET,
  MAX_ARTEFACT_STORAGE_BYTES,
  MAX_ARTEFACT_UPLOAD_BYTES,
} from "@nech/domain";
import { FILE_STORE } from "../../db/tests/file-store-env";
import { SUPABASE_JWT_SECRET } from "../../db/tests/sign-in-env";
import { signTestJwt } from "../../db/tests/test-env";
import { Cause, Effect, Exit } from "effect";
import {
  createMemoryArtefactObjectStore,
  createSupabaseArtefactObjectStore,
  DEFAULT_MAX_STORAGE_RESPONSE_BYTES,
  DEFAULT_STORAGE_TOTAL_TIMEOUT_MS,
  makeArtefactObjectStoreService,
  parseConfiguredStorageOrigin,
  resolveSupabaseStorageConfigFromEnv,
  runConfiguredStorageRequest,
  validateStorageRequestPath,
} from "../src";

describe("B12 configured Storage egress transport and private Supabase Storage client", () => {
  let stubServer: ReturnType<typeof Bun.serve> | undefined;
  let stubPort = 0;

  beforeAll(() => {
    stubServer = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(req) {
        const url = new URL(req.url);
        if (url.pathname === "/storage/v1/redirect") {
          return new Response(null, {
            status: 302,
            headers: { location: "https://evil.example/steal" },
          });
        }
        if (url.pathname === "/storage/v1/object/artefacts/big") {
          return new Response(Buffer.alloc(2048, 0x41), {
            status: 200,
            headers: { "content-type": "application/octet-stream" },
          });
        }
        if (url.pathname === "/storage/v1/object/artefacts/slow") {
          return new Promise<Response>((resolve) => {
            setTimeout(() => {
              resolve(new Response("late", { status: 200 }));
            }, 400);
          });
        }
        return new Response("ok", { status: 200 });
      },
    });
    stubPort = stubServer.port ?? 0;
  });

  afterAll(() => {
    stubServer?.stop(true);
  });

  test("[control:b12-storage-client] enforces configured Storage URL policy, path traversal rejection, redirect refusal, response cap, sentinel redaction, and memory store", async () => {
    expect(
      parseConfiguredStorageOrigin("https://abc.supabase.co", {
        nodeEnv: "production",
      }).ok,
    ).toBe(true);
    expect(
      parseConfiguredStorageOrigin("http://127.0.0.1:55321", {
        nodeEnv: "test",
      }).ok,
    ).toBe(true);
    expect(
      parseConfiguredStorageOrigin("http://localhost:55321", {
        nodeEnv: "development",
      }).ok,
    ).toBe(true);
    expect(
      parseConfiguredStorageOrigin("http://[::1]:55321", {
        nodeEnv: "test",
      }).ok,
    ).toBe(true);

    expect(
      parseConfiguredStorageOrigin("http://127.0.0.1:55321", {
        nodeEnv: "production",
      }).ok,
    ).toBe(false);
    expect(
      parseConfiguredStorageOrigin("http://abc.supabase.co", {
        nodeEnv: "test",
      }).ok,
    ).toBe(false);
    expect(
      parseConfiguredStorageOrigin("https://user:pass@abc.supabase.co").ok,
    ).toBe(false);
    expect(parseConfiguredStorageOrigin("https://abc.supabase.co?x=1").ok).toBe(
      false,
    );
    expect(
      parseConfiguredStorageOrigin("https://abc.supabase.co/../etc").ok,
    ).toBe(false);
    expect(
      parseConfiguredStorageOrigin("https://abc.supabase.co\\..\\evil").ok,
    ).toBe(false);
    expect(parseConfiguredStorageOrigin("https://@abc.supabase.co").ok).toBe(
      false,
    );
    expect(
      resolveSupabaseStorageConfigFromEnv({
        NECH_STORAGE_URL: "",
        SUPABASE_URL: "http://127.0.0.1:55321",
        NECH_STORAGE_SERVICE_KEY: "   ",
        SUPABASE_SERVICE_ROLE_KEY: "sb_secret_fallback_key_123456",
        NODE_ENV: "test",
      }).ok,
    ).toBe(true);

    expect(
      validateStorageRequestPath("/storage/v1/object/artefacts/a/b/c").ok,
    ).toBe(true);
    expect(validateStorageRequestPath("/rest/v1/artefacts").ok).toBe(false);
    expect(
      validateStorageRequestPath("/storage/v1/object/artefacts/../secret").ok,
    ).toBe(false);
    expect(
      validateStorageRequestPath("/storage/v1/object/artefacts/%2e%2e/secret")
        .ok,
    ).toBe(false);
    expect(
      validateStorageRequestPath("/storage/v1/object/artefacts/a?token=1").ok,
    ).toBe(false);

    const stubOrigin = parseConfiguredStorageOrigin(
      `http://127.0.0.1:${stubPort}`,
      { nodeEnv: "test" },
    );
    expect(stubOrigin.ok).toBe(true);
    if (!stubOrigin.ok) return;

    const redirectRes = await runConfiguredStorageRequest(stubOrigin.value, {
      method: "GET",
      path: "/storage/v1/redirect",
    });
    expect(redirectRes.ok).toBe(false);
    if (!redirectRes.ok) {
      expect(redirectRes.error._tag).toBe("RedirectRefused");
    }

    const fakeKey = "sb_secret_unit_test_redaction_sentinel_99999";
    const stubStore = createSupabaseArtefactObjectStore({
      origin: stubOrigin.value,
      serviceRoleKey: fakeKey,
    });
    const tooLarge = await stubStore.getObject("artefacts", "big", 512);
    expect(tooLarge).toEqual({
      ok: false,
      error: { _tag: "ObjectTooLarge", maxBytes: 512 },
    });

    const throwSentinel = "sb_secret_thrown_object_store_999111";
    const throwingService = makeArtefactObjectStoreService({
      openObjectStream: async () => {
        throw new Error(throwSentinel);
      },
      listObjects: async () => {
        throw new Error(throwSentinel);
      },
      ensurePrivateBucket: async () => {
        throw new Error(`boom ${throwSentinel}`);
      },
      putObject: async () => {
        throw new Error(`boom ${throwSentinel}`);
      },
      getObject: async () => {
        throw new Error(`boom ${throwSentinel}`);
      },
      deleteObject: async () => {
        throw new Error(`boom ${throwSentinel}`);
      },
    });
    const thrownExit = await Effect.runPromiseExit(
      throwingService.getObject("artefacts", "k"),
    );
    expect(Exit.isFailure(thrownExit)).toBe(true);
    if (Exit.isFailure(thrownExit)) {
      const fail = Cause.findFail(thrownExit.cause);
      expect(fail._tag).toBe("Success");
      if (fail._tag === "Success") {
        expect(fail.success.error._tag).toBe("StorageUnavailable");
        if (fail.success.error._tag === "StorageUnavailable") {
          expect(fail.success.error.reason).not.toContain(throwSentinel);
        }
      }
    }

    const unreachableOrigin = parseConfiguredStorageOrigin(
      "http://127.0.0.1:1",
      { nodeEnv: "test" },
    );
    expect(unreachableOrigin.ok).toBe(true);
    if (unreachableOrigin.ok) {
      const unreachableStore = createSupabaseArtefactObjectStore({
        origin: unreachableOrigin.value,
        serviceRoleKey: fakeKey,
      });
      const failed = await unreachableStore.ensurePrivateBucket();
      expect(failed.ok).toBe(false);
      if (!failed.ok && failed.error._tag === "StorageUnavailable") {
        expect(failed.error.reason).not.toContain(fakeKey);
      }
    }

    expect(
      resolveSupabaseStorageConfigFromEnv({
        NODE_ENV: "test",
        SUPABASE_URL: "http://127.0.0.1:55321",
        SUPABASE_SERVICE_ROLE_KEY: fakeKey,
      }).ok,
    ).toBe(true);
    expect(resolveSupabaseStorageConfigFromEnv({}).ok).toBe(false);

    const mem = createMemoryArtefactObjectStore();
    expect((await mem.ensurePrivateBucket()).ok).toBe(true);
    const bytes = Buffer.from("hello memory store", "utf8");
    expect(
      (
        await mem.putObject({
          bucket: ARTEFACT_BUCKET,
          objectKey: "w/a/v",
          bytes,
          contentType: "text/plain",
        })
      ).ok,
    ).toBe(true);
    expect(
      await mem.putObject({
        bucket: ARTEFACT_BUCKET,
        objectKey: "w/a/v",
        bytes,
        contentType: "text/plain",
      }),
    ).toEqual({
      ok: false,
      error: {
        _tag: "ObjectAlreadyExists",
        bucket: ARTEFACT_BUCKET,
        objectKey: "w/a/v",
      },
    });
    const got = await mem.getObject(ARTEFACT_BUCKET, "w/a/v");
    expect(got.ok).toBe(true);
    if (got.ok) {
      expect(Buffer.from(got.value.bytes).toString("utf8")).toBe(
        "hello memory store",
      );
    }
    expect(await mem.getObject(ARTEFACT_BUCKET, "w/a/v", 4)).toEqual({
      ok: false,
      error: { _tag: "ObjectTooLarge", maxBytes: 4 },
    });
    expect((await mem.deleteObject(ARTEFACT_BUCKET, "w/a/v")).ok).toBe(true);
    expect((await mem.deleteObject(ARTEFACT_BUCKET, "w/a/v")).ok).toBe(true);
    expect(await mem.getObject(ARTEFACT_BUCKET, "w/a/v")).toEqual({
      ok: false,
      error: {
        _tag: "ObjectNotFound",
        bucket: ARTEFACT_BUCKET,
        objectKey: "w/a/v",
      },
    });
  });

  test("[control:b12-bucket-private] provisions private artefacts bucket on live Supabase Storage, fails closed on public bucket, enforces x-upsert=false, and blocks anon and authenticated direct Storage access", async () => {
    const localEnv = FILE_STORE;
    const origin = parseConfiguredStorageOrigin(localEnv.url, {
      nodeEnv: "test",
    });
    expect(origin.ok).toBe(true);
    if (!origin.ok) return;

    const store = createSupabaseArtefactObjectStore({
      origin: origin.value,
      serviceRoleKey: localEnv.serviceRoleKey,
    });

    const ensured = await Promise.all([
      store.ensurePrivateBucket(ARTEFACT_BUCKET),
      store.ensurePrivateBucket(ARTEFACT_BUCKET),
    ]);
    expect(ensured[0]).toEqual({ ok: true, value: undefined });
    expect(ensured[1]).toEqual({ ok: true, value: undefined });

    const tempPublicBucket = `nech-pub-probe-${randomUUID().slice(0, 8)}`;
    try {
      const createPub = await runConfiguredStorageRequest(origin.value, {
        method: "POST",
        path: "/storage/v1/bucket",
        headers: {
          apikey: localEnv.serviceRoleKey,
          Authorization: `Bearer ${localEnv.serviceRoleKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          id: tempPublicBucket,
          name: tempPublicBucket,
          public: true,
        }),
        secretSentinels: [localEnv.serviceRoleKey],
      });
      expect(createPub.ok).toBe(true);

      const rejectedPublic = await store.ensurePrivateBucket(tempPublicBucket);
      expect(rejectedPublic).toEqual({
        ok: false,
        error: {
          _tag: "StorageUnavailable",
          reason: "configured artefacts bucket is not private",
        },
      });
    } finally {
      await runConfiguredStorageRequest(origin.value, {
        method: "DELETE",
        path: `/storage/v1/bucket/${tempPublicBucket}`,
        headers: {
          apikey: localEnv.serviceRoleKey,
          Authorization: `Bearer ${localEnv.serviceRoleKey}`,
        },
        secretSentinels: [localEnv.serviceRoleKey],
      });
    }

    const objectKey = `${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    const payload = Buffer.from("private artefact payload bytes", "utf8");

    try {
      expect(
        await store.putObject({
          bucket: ARTEFACT_BUCKET,
          objectKey,
          bytes: payload,
          contentType: "text/plain",
        }),
      ).toEqual({ ok: true, value: undefined });

      expect(
        await store.putObject({
          bucket: ARTEFACT_BUCKET,
          objectKey,
          bytes: payload,
          contentType: "text/plain",
        }),
      ).toEqual({
        ok: false,
        error: {
          _tag: "ObjectAlreadyExists",
          bucket: ARTEFACT_BUCKET,
          objectKey,
        },
      });

      const downloaded = await store.getObject(ARTEFACT_BUCKET, objectKey);
      expect(downloaded.ok).toBe(true);
      if (downloaded.ok) {
        expect(Buffer.from(downloaded.value.bytes).equals(payload)).toBe(true);
      }

      const tooSmallCap = await store.getObject(ARTEFACT_BUCKET, objectKey, 4);
      expect(tooSmallCap).toEqual({
        ok: false,
        error: { _tag: "ObjectTooLarge", maxBytes: 4 },
      });

      const anonGet = await runConfiguredStorageRequest(origin.value, {
        method: "GET",
        path: `/storage/v1/object/${ARTEFACT_BUCKET}/${objectKey}`,
        headers: {
          apikey: localEnv.anonKey,
          Authorization: `Bearer ${localEnv.anonKey}`,
        },
      });
      expect(anonGet.ok).toBe(true);
      if (anonGet.ok) {
        expect(anonGet.value.status).not.toBe(200);
      }

      const anonPublicGet = await runConfiguredStorageRequest(origin.value, {
        method: "GET",
        path: `/storage/v1/object/public/${ARTEFACT_BUCKET}/${objectKey}`,
      });
      expect(anonPublicGet.ok).toBe(true);
      if (anonPublicGet.ok) {
        expect(anonPublicGet.value.status).not.toBe(200);
      }

      const supabaseJwtSecret = SUPABASE_JWT_SECRET;
      const nowSec = Math.floor(Date.now() / 1000);
      const authJwt = signTestJwt(
        {
          sub: randomUUID(),
          role: "authenticated",
          aud: "authenticated",
          iss: "supabase-demo",
          iat: nowSec,
          exp: nowSec + 3600,
        },
        supabaseJwtSecret,
      );

      const authGet = await runConfiguredStorageRequest(origin.value, {
        method: "GET",
        path: `/storage/v1/object/${ARTEFACT_BUCKET}/${objectKey}`,
        headers: {
          apikey: localEnv.anonKey,
          Authorization: `Bearer ${authJwt}`,
        },
      });
      expect(authGet.ok).toBe(true);
      if (authGet.ok) {
        expect(authGet.value.status).not.toBe(200);
      }

      const authPut = await runConfiguredStorageRequest(origin.value, {
        method: "POST",
        path: `/storage/v1/object/${ARTEFACT_BUCKET}/${randomUUID()}/${randomUUID()}/${randomUUID()}`,
        headers: {
          apikey: localEnv.anonKey,
          Authorization: `Bearer ${authJwt}`,
          "Content-Type": "text/plain",
        },
        body: "unauthorized direct upload",
      });
      expect(authPut.ok).toBe(true);
      if (authPut.ok) {
        expect(authPut.value.status).not.toBe(200);
        expect(authPut.value.status).not.toBe(201);
      }
    } finally {
      expect(await store.deleteObject(ARTEFACT_BUCKET, objectKey)).toEqual({
        ok: true,
        value: undefined,
      });
      expect(await store.deleteObject(ARTEFACT_BUCKET, objectKey)).toEqual({
        ok: true,
        value: undefined,
      });
    }
  });

  test("[control:b13-storage-100mib] raises default Storage read cap to 100 MiB with 45s timeout while preserving HTTP upload 25 MiB separation", async () => {
    expect(DEFAULT_STORAGE_TOTAL_TIMEOUT_MS).toBe(45_000);
    expect(DEFAULT_MAX_STORAGE_RESPONSE_BYTES).toBe(
      MAX_ARTEFACT_STORAGE_BYTES + 65_536,
    );
    expect(MAX_ARTEFACT_STORAGE_BYTES).toBe(104_857_600);
    expect(MAX_ARTEFACT_UPLOAD_BYTES).toBe(26_214_400);

    const mem = createMemoryArtefactObjectStore();
    const aboveHttpUploadCap = Buffer.alloc(
      MAX_ARTEFACT_UPLOAD_BYTES + 1024,
      0x5a,
    );
    const key = `${randomUUID()}/${randomUUID()}/${randomUUID()}`;
    expect(
      (
        await mem.putObject({
          bucket: ARTEFACT_BUCKET,
          objectKey: key,
          bytes: aboveHttpUploadCap,
          contentType: "application/zip",
        })
      ).ok,
    ).toBe(true);

    const fetched = await mem.getObject(ARTEFACT_BUCKET, key);
    expect(fetched.ok).toBe(true);
    if (fetched.ok) {
      expect(fetched.value.bytes.byteLength).toBe(
        MAX_ARTEFACT_UPLOAD_BYTES + 1024,
      );
    }

    const parsedOrigin = parseConfiguredStorageOrigin(
      `http://127.0.0.1:${stubPort}`,
      { nodeEnv: "test" },
    );
    expect(parsedOrigin.ok).toBe(true);
    if (!parsedOrigin.ok) return;
    const stubStore = createSupabaseArtefactObjectStore({
      origin: parsedOrigin.value,
      serviceRoleKey: "test-key",
    });
    const expiredBudget = await stubStore.getObject(
      ARTEFACT_BUCKET,
      "slow",
      MAX_ARTEFACT_STORAGE_BYTES,
      { timeoutMs: 0 },
    );
    expect(expiredBudget).toEqual({
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "storage request time budget exceeded",
      },
    });
    const boundedSlow = await stubStore.getObject(
      ARTEFACT_BUCKET,
      "slow",
      MAX_ARTEFACT_STORAGE_BYTES,
      { timeoutMs: 50 },
    );
    expect(boundedSlow.ok).toBe(false);
    if (!boundedSlow.ok) {
      expect(boundedSlow.error._tag).toBe("StorageUnavailable");
    }
    const expiredDelete = await stubStore.deleteObject(
      ARTEFACT_BUCKET,
      "slow",
      { timeoutMs: 0 },
    );
    expect(expiredDelete).toEqual({
      ok: false,
      error: {
        _tag: "StorageUnavailable",
        reason: "storage request time budget exceeded",
      },
    });
    const boundedSlowDelete = await stubStore.deleteObject(
      ARTEFACT_BUCKET,
      "slow",
      { timeoutMs: 50 },
    );
    expect(boundedSlowDelete.ok).toBe(false);
    if (!boundedSlowDelete.ok) {
      expect(boundedSlowDelete.error._tag).toBe("StorageUnavailable");
    }
  });

  test("HEAD responses advertising Content-Length above 65,536 bytes succeed while GET still enforces the cap", async () => {
    const headServer = http.createServer((req, res) => {
      if (req.url === "/storage/v1/object/artefacts/large-export.zip") {
        res.writeHead(200, {
          "content-type": "application/zip",
          "content-length": "1048576",
        });
        res.end();
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      headServer.listen(0, "127.0.0.1", () => resolve());
    });
    const address = headServer.address();
    if (address === null || typeof address === "string") {
      headServer.close();
      throw new Error("failed to bind head test server");
    }
    try {
      const origin = parseConfiguredStorageOrigin(
        `http://127.0.0.1:${address.port}`,
        { nodeEnv: "test" },
      );
      expect(origin.ok).toBe(true);
      if (!origin.ok) return;
      const headOk = await runConfiguredStorageRequest(
        origin.value,
        {
          method: "HEAD",
          path: "/storage/v1/object/artefacts/large-export.zip",
        },
        { maxResponseBytes: 65_536 },
      );
      expect(headOk.ok).toBe(true);
      if (headOk.ok) {
        expect(headOk.value.status).toBe(200);
        expect(headOk.value.headers["content-length"]).toBe("1048576");
      }
      const getTooLarge = await runConfiguredStorageRequest(
        origin.value,
        {
          method: "GET",
          path: "/storage/v1/object/artefacts/large-export.zip",
        },
        { maxResponseBytes: 65_536 },
      );
      expect(getTooLarge.ok).toBe(false);
      if (!getTooLarge.ok) {
        expect(getTooLarge.error._tag).toBe("ResponseBodyTooLarge");
      }
    } finally {
      await new Promise<void>((resolve) => {
        headServer.close(() => resolve());
      });
    }
  });

  test("probeBucket provisions a missing artefacts bucket as private and fails closed on public buckets", async () => {
    let exists = false;
    let isPublic = false;
    let createCalls = 0;
    let createdPublic: unknown;
    const bucketServer = http.createServer((req, res) => {
      if (req.url === "/storage/v1/bucket/artefacts" && req.method === "GET") {
        if (!exists) {
          res.writeHead(404, { "content-type": "application/json" });
          res.end(
            JSON.stringify({ statusCode: "404", error: "Bucket not found" }),
          );
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ id: "artefacts", public: isPublic }));
        return;
      }
      if (req.url === "/storage/v1/bucket" && req.method === "POST") {
        const chunks: Buffer[] = [];
        req.on("data", (chunk: Buffer) => chunks.push(chunk));
        req.on("end", () => {
          createCalls += 1;
          const body: unknown = JSON.parse(
            Buffer.concat(chunks).toString("utf8"),
          );
          if (typeof body === "object" && body !== null && "public" in body) {
            createdPublic = Object.getOwnPropertyDescriptor(
              body,
              "public",
            )?.value;
          }
          exists = true;
          isPublic = createdPublic === true;
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ name: "artefacts" }));
        });
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      bucketServer.listen(0, "127.0.0.1", () => resolve());
    });
    const address = bucketServer.address();
    if (address === null || typeof address === "string") {
      bucketServer.close();
      throw new Error("failed to bind bucket probe test server");
    }
    try {
      const origin = parseConfiguredStorageOrigin(
        `http://127.0.0.1:${address.port}`,
        { nodeEnv: "test" },
      );
      expect(origin.ok).toBe(true);
      if (!origin.ok) return;
      const store = createSupabaseArtefactObjectStore({
        origin: origin.value,
        serviceRoleKey: "test-key",
      });
      expect(await store.probeBucket()).toBe(true);
      expect(createCalls).toBe(1);
      expect(createdPublic).toBe(false);
      expect(await store.probeBucket()).toBe(true);
      expect(createCalls).toBe(1);
      isPublic = true;
      expect(await store.probeBucket()).toBe(false);
    } finally {
      await new Promise<void>((resolve) => {
        bucketServer.close(() => resolve());
      });
    }
  });

  test("physical object probe detects a missing blob even when metadata-only HEAD returns 200", async () => {
    const ghostServer = http.createServer((req, res) => {
      if (req.url === "/storage/v1/object/artefacts/ghost-blob") {
        if (req.method === "HEAD") {
          res.writeHead(200, {
            "content-type": "application/octet-stream",
            "content-length": "42",
          });
          res.end();
          return;
        }
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            statusCode: "404",
            error: "not_found",
            message: "Object not found",
            code: "NoSuchKey",
          }),
        );
        return;
      }
      if (req.url === "/storage/v1/object/artefacts/ranged-416-missing") {
        if (req.headers.range === "bytes=0-0") {
          res.writeHead(416, { "content-type": "application/json" });
          res.end(
            JSON.stringify({
              statusCode: "416",
              error: "invalid_range",
              message: "Invalid range",
            }),
          );
          return;
        }
        res.writeHead(400, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            statusCode: "404",
            error: "not_found",
            message: "Object not found",
          }),
        );
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise<void>((resolve) => {
      ghostServer.listen(0, "127.0.0.1", () => resolve());
    });
    const address = ghostServer.address();
    if (address === null || typeof address === "string") {
      ghostServer.close();
      throw new Error("failed to bind ghost blob server");
    }
    try {
      const origin = parseConfiguredStorageOrigin(
        `http://127.0.0.1:${address.port}`,
        { nodeEnv: "test" },
      );
      expect(origin.ok).toBe(true);
      if (!origin.ok) return;
      const store = createSupabaseArtefactObjectStore({
        origin: origin.value,
        serviceRoleKey: "test-key",
      });
      expect(await store.probeObject?.(ARTEFACT_BUCKET, "ghost-blob")).toEqual({
        ok: true,
        value: false,
      });
      expect(
        await store.probeObject?.(ARTEFACT_BUCKET, "ranged-416-missing"),
      ).toEqual({
        ok: true,
        value: false,
      });
    } finally {
      await new Promise<void>((resolve) => {
        ghostServer.close(() => resolve());
      });
    }

    const localEnv = FILE_STORE;
    const liveOrigin = parseConfiguredStorageOrigin(localEnv.url, {
      nodeEnv: "test",
    });
    expect(liveOrigin.ok).toBe(true);
    if (!liveOrigin.ok) return;
    const liveStore = createSupabaseArtefactObjectStore({
      origin: liveOrigin.value,
      serviceRoleKey: localEnv.serviceRoleKey,
    });
    expect((await liveStore.ensurePrivateBucket(ARTEFACT_BUCKET)).ok).toBe(
      true,
    );
    const largeKey = `${randomUUID()}/${randomUUID()}/large.bin`;
    const emptyKey = `${randomUUID()}/${randomUUID()}/empty.bin`;
    try {
      expect(
        (
          await liveStore.putObject({
            bucket: ARTEFACT_BUCKET,
            objectKey: largeKey,
            bytes: Buffer.alloc(100_000, 0x42),
            contentType: "application/octet-stream",
          })
        ).ok,
      ).toBe(true);
      expect(
        (
          await liveStore.putObject({
            bucket: ARTEFACT_BUCKET,
            objectKey: emptyKey,
            bytes: Buffer.alloc(0),
            contentType: "application/octet-stream",
          })
        ).ok,
      ).toBe(true);
      expect(await liveStore.probeObject?.(ARTEFACT_BUCKET, largeKey)).toEqual({
        ok: true,
        value: true,
      });
      expect(await liveStore.probeObject?.(ARTEFACT_BUCKET, emptyKey)).toEqual({
        ok: true,
        value: true,
      });
    } finally {
      await liveStore.deleteObject(ARTEFACT_BUCKET, largeKey);
      await liveStore.deleteObject(ARTEFACT_BUCKET, emptyKey);
    }
    expect(await liveStore.probeObject?.(ARTEFACT_BUCKET, largeKey)).toEqual({
      ok: true,
      value: false,
    });
    expect(await liveStore.probeObject?.(ARTEFACT_BUCKET, emptyKey)).toEqual({
      ok: true,
      value: false,
    });
  });
});
