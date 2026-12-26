import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authorizeWorkerArtefactScan,
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  parseConversationId,
  parseParticipantId,
  parseWorkspaceId,
  type ArtefactId,
  type ArtefactVersionId,
  type MachinePrincipal,
} from "@nech/auth";
import {
  ARTEFACT_BUCKET,
  Conflict,
  EICAR_STANDARD_TEST_STRING,
  Forbidden,
  StorageUnavailable,
  buildArtefactStorageObjectKey,
  parsePublishArtefactCommand,
  type ArtefactSummarySnapshot,
  type ArtefactVersionSnapshot,
  type PublishedArtefactSnapshot,
} from "@nech/domain";
import { COMMIT_OUTCOME_UNKNOWN } from "@nech/contracts";
import { Cause, Context, Effect, Exit, Fiber, Layer } from "effect";
import {
  ArtefactObjectStore,
  ArtefactScanEnvironment,
  ArtefactScanService,
  ArtefactScanServiceLive,
  ArtefactScanUnitOfWork,
  ArtefactService,
  ArtefactServiceLive,
  ArtefactUnitOfWork,
  commitArtefactScan,
  DEFAULT_ARTEFACT_SCAN_ENVIRONMENT,
  LocalMalwareScannerLive,
  PictureMaker,
  ObjectAlreadyExists,
  ObjectNotFound,
  ParticipantInvocation,
  type ArtefactObjectStoreService,
  type ArtefactRepository,
  type ArtefactScanUnitOfWorkService,
  type ArtefactUnitOfWorkService,
  type ClaimArtefactScanOutcome,
  type CompleteArtefactScanCommand,
} from "../src";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

async function makePrincipal(
  workspaceId: string,
  participantId: string,
  scopes: readonly string[],
): Promise<MachinePrincipal> {
  const token = `nech_pat_app_${randomUUID()}`;
  const ws = must(parseWorkspaceId(workspaceId));
  const authed = await authenticateBearerToken(
    {
      async consumeContactBudget() {
        return { ok: true, value: { _tag: "Allowed" } };
      },
      async lookupCredentialByHash(hash) {
        if (hash !== hashBearerToken(token)) {
          return { ok: true, value: undefined };
        }
        return {
          ok: true,
          value: {
            credentialId: randomUUID(),
            workspaceId,
            participantId,
            connectionId: randomUUID(),
            contactId: null,
            principalKind: "machine",
            contactStatus: null,
            scopes,
            revokedAt: null,
            expiresAt: null,
          },
        };
      },
      async lookupOAuthAccessCredentialByHash() {
        return { ok: true, value: undefined };
      },
      async lookupHumanParticipant() {
        return { ok: true, value: undefined };
      },
      async listHumanWorkspaces() {
        return { ok: true, value: [] };
      },
      async lookupOutboxForWorker() {
        return { ok: true, value: undefined };
      },
      async consumeStreamTicket() {
        return { ok: true, value: undefined };
      },
    },
    token,
    ws,
  );
  if (!authed.ok || authed.value.kind !== "machine") {
    throw new Error("failed to create test machine principal");
  }
  return authed.value;
}

function makeFakeObjectStore() {
  const blobs = new Map<string, Uint8Array>();
  let putCalls = 0;
  let deleteCalls = 0;
  let failGet = false;

  const service: ArtefactObjectStoreService = {
    ensurePrivateBucket: () => Effect.void,
    putObject: (input) =>
      Effect.sync(() => {
        putCalls += 1;
        blobs.set(
          `${input.bucket}:${input.objectKey}`,
          new Uint8Array(input.bytes),
        );
      }),
    getObject: (bucket, objectKey) => {
      if (failGet) {
        return Effect.fail(
          new StorageUnavailable({ reason: "simulated outage" }),
        );
      }
      const found = blobs.get(`${bucket}:${objectKey}`);
      if (found === undefined) {
        return Effect.fail(new ObjectNotFound({ bucket, objectKey }));
      }
      return Effect.succeed({
        bytes: new Uint8Array(found),
        contentType: "application/octet-stream",
      });
    },
    deleteObject: (bucket, objectKey) =>
      Effect.sync(() => {
        deleteCalls += 1;
        blobs.delete(`${bucket}:${objectKey}`);
      }),
  };

  return {
    service,
    blobs,
    getPutCalls: () => putCalls,
    getDeleteCalls: () => deleteCalls,
    setFailGet: (value: boolean) => {
      failGet = value;
    },
  };
}

const noPictures = Layer.succeed(PictureMaker, {
  withMemory: (_picture, work) => work,
  find: () => undefined,
  make: ({ bytes }) => Effect.succeed(bytes),
});

describe("B12 Artefact application service and quarantine scan pipeline", () => {
  test("[control:b12-preflight-orphan] avoids Storage puts on denied/replayed preflight, cleans up orphans on DB failure or losing race, and enforces verified download and safe preview", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const convId = must(parseConversationId(randomUUID()));
    const partId = must(parseParticipantId(randomUUID()));
    const writePrincipal = await makePrincipal(wsId, partId, [
      "artefacts:read",
      "artefacts:write",
    ]);
    const readOnlyPrincipal = await makePrincipal(wsId, partId, [
      "artefacts:read",
    ]);

    const fakeStore = makeFakeObjectStore();
    const now = new Date("2026-12-08T12:00:00Z");
    const existingArtId = generateArtefactId();
    const existingVerId = generateArtefactVersionId();
    const sampleBytes = Buffer.from("clean artefact text body", "utf8");
    const sampleSha = computeSha256Hex(sampleBytes);

    const makeSnapshot = (
      artId: ArtefactId,
      verId: ArtefactVersionId,
      overrides?: {
        readonly replayed?: boolean;
        readonly scanStatus?: "pending" | "clean" | "quarantined";
        readonly detectedMimeType?: string;
        readonly revokedAt?: Date | null;
      },
    ): PublishedArtefactSnapshot => {
      const artefact: ArtefactSummarySnapshot = {
        id: artId,
        conversationId: convId,
        requestId: null,
        sourceMessageId: null,
        createdByParticipantId: partId,
        title: "Spec",
        description: null,
        latestVersionNumber: 1,
        revokedAt: overrides?.revokedAt ?? null,
        revokedByParticipantId: null,
        revokeReason: null,
        isRestricted: false,
        createdAt: now,
        updatedAt: now,
      };
      const version: ArtefactVersionSnapshot = {
        id: verId,
        artefactId: artId,
        versionNumber: 1,
        uploadedByParticipantId: partId,
        filename: "spec.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: overrides?.detectedMimeType ?? "text/plain",
        sizeBytes: sampleBytes.length,
        sha256: sampleSha,
        scanStatus: overrides?.scanStatus ?? "pending",
        scanVerdict: null,
        scanEngine: null,
        scannedAt: overrides?.scanStatus === "clean" ? now : null,
        revokedAt: null,
        revokedByParticipantId: null,
        revokeReason: null,
        createdAt: now,
        updatedAt: now,
      };
      return { artefact, version, replayed: overrides?.replayed ?? false };
    };

    let mode:
      | "deny_preflight"
      | "replay_preflight"
      | "fail_commit"
      | "unknown_commit"
      | "defect_after_commit"
      | "race_replay_commit"
      | "ok" = "deny_preflight";
    let storedMeta = makeSnapshot(existingArtId, existingVerId, {
      scanStatus: "clean",
    });
    const cleanKey = buildArtefactStorageObjectKey(
      wsId,
      existingArtId,
      existingVerId,
    );
    fakeStore.blobs.set(`${ARTEFACT_BUCKET}:${cleanKey}`, sampleBytes);

    const repo: ArtefactRepository = {
      createUploadAddress: () => Effect.die("not used"),
      takeUploadTry: () => Effect.die("not used"),
      startUpload: () => Effect.die("not used"),
      closeUpload: () => Effect.die("not used"),
      preflightPublish: () => {
        if (mode === "deny_preflight") {
          return Effect.fail(new Conflict({ reason: "conversation archived" }));
        }
        if (mode === "replay_preflight") {
          return Effect.succeed({
            _tag: "Replayed",
            value: makeSnapshot(existingArtId, existingVerId, {
              replayed: true,
            }),
          });
        }
        return Effect.succeed({ _tag: "Ready" });
      },
      publishVersion: (input) => {
        if (mode === "fail_commit") {
          return Effect.fail(
            new StorageUnavailable({ reason: "db commit aborted" }),
          );
        }
        if (mode === "defect_after_commit")
          return Effect.die(new Error("no typed failure"));
        if (mode === "unknown_commit") {
          return Effect.fail(
            new StorageUnavailable({ reason: COMMIT_OUTCOME_UNKNOWN }),
          );
        }
        if (mode === "race_replay_commit") {
          return Effect.succeed(
            makeSnapshot(existingArtId, existingVerId, { replayed: true }),
          );
        }
        return Effect.succeed(makeSnapshot(input.artefactId, input.versionId));
      },
      resolveHeldFile: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
      resolveDownload: () =>
        Effect.succeed({
          artefactId: storedMeta.artefact.id,
          versionId: storedMeta.version.id,
          versionNumber: storedMeta.version.versionNumber,
          storageBucket: ARTEFACT_BUCKET,
          storageObjectKey: cleanKey,
          filename: storedMeta.version.filename,
          declaredMimeType: storedMeta.version.declaredMimeType,
          detectedMimeType: storedMeta.version.detectedMimeType,
          sizeBytes: storedMeta.version.sizeBytes,
          sha256: storedMeta.version.sha256,
          picturePoints: null,
        }),
      listArtefacts: () =>
        Effect.succeed({ artefacts: [], hasMore: false, nextCursor: null }),
      getArtefact: () =>
        Effect.succeed({
          artefact: storedMeta.artefact,
          versions: [storedMeta.version],
        }),
      revokeArtefact: () =>
        Effect.succeed({
          artefactId: existingArtId,
          versionId: null,
          versionNumber: null,
          revokedAt: now,
          replayed: false,
        }),
      adminRevokeArtefact: () =>
        Effect.succeed({
          artefactId: existingArtId,
          versionId: null,
          versionNumber: null,
          revokedAt: now,
          replayed: false,
        }),
    };

    const layer = Layer.provideMerge(
      ArtefactServiceLive,
      Layer.mergeAll(
        Layer.succeed(ArtefactUnitOfWork, {
          transaction: (_principal, run) => run(repo),
        }),
        Layer.succeed(ArtefactObjectStore, fakeStore.service),
        noPictures,
      ),
    );

    const runWith = <A, E>(
      principal: MachinePrincipal,
      eff: Effect.Effect<A, E, ArtefactService | ParticipantInvocation>,
    ) =>
      Effect.runPromiseExit(
        eff.pipe(
          Effect.provide(layer),
          Effect.provideService(ParticipantInvocation, {
            currentPrincipal: Effect.succeed(principal),
          }),
        ),
      );

    const cmdExit = Effect.runSyncExit(
      parsePublishArtefactCommand({
        conversationId: convId,
        title: "Spec",
        filename: "spec.txt",
        mimeType: "text/plain",
        encoding: "utf8",
        content: "clean artefact text body",
        idempotencyKey: "app-k-1",
      }),
    );
    expect(Exit.isSuccess(cmdExit)).toBe(true);
    if (!Exit.isSuccess(cmdExit)) return;
    const cmd = cmdExit.value;

    const callService = <A, E>(
      principal: MachinePrincipal,
      fn: (
        svc: Context.Service.Shape<typeof ArtefactService>,
      ) => Effect.Effect<A, E, ParticipantInvocation>,
    ) =>
      runWith(
        principal,
        Effect.gen(function* () {
          const svc = yield* ArtefactService;
          return yield* fn(svc);
        }),
      );

    const noScope = await callService(readOnlyPrincipal, (svc) =>
      svc.publish(cmd),
    );
    expect(Exit.isFailure(noScope)).toBe(true);
    expect(fakeStore.getPutCalls()).toBe(0);

    mode = "deny_preflight";
    const denied = await callService(writePrincipal, (svc) => svc.publish(cmd));
    expect(Exit.isFailure(denied)).toBe(true);
    expect(fakeStore.getPutCalls()).toBe(0);

    mode = "replay_preflight";
    const replayedPreflight = await callService(writePrincipal, (svc) =>
      svc.publish(cmd),
    );
    expect(Exit.isSuccess(replayedPreflight)).toBe(true);
    expect(fakeStore.getPutCalls()).toBe(0);

    mode = "fail_commit";
    const failedCommit = await callService(writePrincipal, (svc) =>
      svc.publish(cmd),
    );
    expect(Exit.isFailure(failedCommit)).toBe(true);
    expect(fakeStore.getPutCalls()).toBe(1);
    expect(fakeStore.getDeleteCalls()).toBe(1);
    expect(fakeStore.blobs.size).toBe(1);

    for (const [unproven, putCalls] of [
      ["unknown_commit", 2],
      ["defect_after_commit", 3],
    ] as const) {
      mode = unproven;
      const attempt = await callService(writePrincipal, (svc) =>
        svc.publish(cmd),
      );
      expect(Exit.isFailure(attempt)).toBe(true);
      expect(fakeStore.getPutCalls()).toBe(putCalls);
      expect(fakeStore.getDeleteCalls()).toBe(1);
      expect(fakeStore.blobs.size).toBe(putCalls);
    }
    for (const key of [...fakeStore.blobs.keys()].slice(1))
      fakeStore.blobs.delete(key);

    mode = "race_replay_commit";
    const racedCommit = await callService(writePrincipal, (svc) =>
      svc.publish(cmd),
    );
    expect(Exit.isSuccess(racedCommit)).toBe(true);
    expect(fakeStore.getPutCalls()).toBe(4);
    expect(fakeStore.getDeleteCalls()).toBe(2);
    expect(fakeStore.blobs.size).toBe(1);

    const previewClean = await callService(writePrincipal, (svc) =>
      svc.get({
        _tag: "GetArtefactQuery",
        artefactId: existingArtId,
        versionNumber: 1,
        includeContent: true,
      }),
    );
    expect(Exit.isSuccess(previewClean)).toBe(true);
    if (Exit.isSuccess(previewClean)) {
      expect(previewClean.value.content).toBe("clean artefact text body");
      expect(previewClean.value.contentEncoding).toBe("utf8");
      expect(previewClean.value.previewUnavailableReason).toBeNull();
    }

    storedMeta = makeSnapshot(existingArtId, existingVerId, {
      scanStatus: "clean",
      detectedMimeType: "text/html",
    });
    const previewHtmlBlocked = await callService(writePrincipal, (svc) =>
      svc.get({
        _tag: "GetArtefactQuery",
        artefactId: existingArtId,
        versionNumber: 1,
        includeContent: true,
      }),
    );
    expect(Exit.isSuccess(previewHtmlBlocked)).toBe(true);
    if (Exit.isSuccess(previewHtmlBlocked)) {
      expect(previewHtmlBlocked.value.content).toBeNull();
      expect(previewHtmlBlocked.value.previewUnavailableReason).toBe(
        "unsupported_mime",
      );
    }

    storedMeta = makeSnapshot(existingArtId, existingVerId, {
      scanStatus: "clean",
      detectedMimeType: "text/plain",
    });
    fakeStore.blobs.set(
      `${ARTEFACT_BUCKET}:${cleanKey}`,
      Buffer.from("corrupted artefact bytes!", "utf8"),
    );
    const dlCorrupt = await callService(writePrincipal, (svc) =>
      svc.download({
        artefactId: existingArtId,
        versionNumber: 1,
        pendingAnswerId: null,
      }),
    );
    expect(Exit.isFailure(dlCorrupt)).toBe(true);
    if (Exit.isFailure(dlCorrupt)) {
      const fail = Cause.findFail(dlCorrupt.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "StorageUnavailable",
      );
    }
    const previewCorrupt = await callService(writePrincipal, (svc) =>
      svc.get({
        _tag: "GetArtefactQuery",
        artefactId: existingArtId,
        versionNumber: 1,
        includeContent: true,
      }),
    );
    expect(Exit.isSuccess(previewCorrupt)).toBe(true);
    if (Exit.isSuccess(previewCorrupt)) {
      expect(previewCorrupt.value.content).toBeNull();
      expect(previewCorrupt.value.previewUnavailableReason).toBe(
        "integrity_mismatch",
      );
    }

    const missingVerMeta = await callService(writePrincipal, (svc) =>
      svc.get({
        _tag: "GetArtefactQuery",
        artefactId: existingArtId,
        versionNumber: 999,
        includeContent: false,
      }),
    );
    expect(Exit.isFailure(missingVerMeta)).toBe(true);
    if (Exit.isFailure(missingVerMeta)) {
      const fail = Cause.findFail(missingVerMeta.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "ArtefactUnavailable",
      );
    }

    let releaseCommit: () => void = () => {};
    let commitStarted: () => void = () => {};
    const commitEntered = new Promise<void>((resolve) => {
      commitStarted = resolve;
    });
    const allowCommit = new Promise<void>((resolve) => {
      releaseCommit = resolve;
    });
    const interruptStore = makeFakeObjectStore();
    const interruptUow: ArtefactUnitOfWorkService = {
      transaction: (_p, fn) =>
        fn({
          createUploadAddress: () => Effect.die("not used"),
          takeUploadTry: () => Effect.die("not used"),
          startUpload: () => Effect.die("not used"),
          closeUpload: () => Effect.die("not used"),
          preflightPublish: () => Effect.succeed({ _tag: "Ready" }),
          publishVersion: (input) =>
            Effect.promise(async () => {
              commitStarted();
              await allowCommit;
              return makeSnapshot(input.artefactId, input.versionId, {
                replayed: false,
              });
            }),
          resolveDownload: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          resolveHeldFile: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          listArtefacts: () =>
            Effect.succeed({ artefacts: [], hasMore: false, nextCursor: null }),
          getArtefact: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          revokeArtefact: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          adminRevokeArtefact: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
        }),
    };
    const interruptLayer = Layer.provideMerge(
      ArtefactServiceLive,
      Layer.mergeAll(
        Layer.succeed(ArtefactUnitOfWork, interruptUow),
        Layer.succeed(ArtefactObjectStore, interruptStore.service),
        noPictures,
      ),
    );
    const interruptCmdExit = Effect.runSyncExit(
      parsePublishArtefactCommand({
        conversationId: convId,
        title: "Commit interrupt safety",
        filename: "safe.txt",
        mimeType: "text/plain",
        encoding: "utf8",
        content: "must survive mid-commit interrupt",
        idempotencyKey: `interrupt-safe-${randomUUID()}`,
      }),
    );
    expect(Exit.isSuccess(interruptCmdExit)).toBe(true);
    if (!Exit.isSuccess(interruptCmdExit)) return;
    const interruptProgram = Effect.gen(function* () {
      const svc = yield* ArtefactService;
      const fiber = yield* Effect.forkChild(
        svc.publish(interruptCmdExit.value),
      );
      yield* Effect.promise(() => commitEntered);
      const interruptFiber = yield* Effect.forkChild(Fiber.interrupt(fiber));
      yield* Effect.promise(async () => {
        await Bun.sleep(15);
        releaseCommit();
      });
      yield* Fiber.join(interruptFiber);
    }).pipe(
      Effect.provideService(ParticipantInvocation, {
        currentPrincipal: Effect.succeed(writePrincipal),
      }),
      Effect.provide(interruptLayer),
    );
    await Effect.runPromise(interruptProgram);
    expect(interruptStore.getDeleteCalls()).toBe(0);
    expect(interruptStore.blobs.size).toBe(1);

    let releasePut: () => void = () => {};
    let putStarted: () => void = () => {};
    const putEntered = new Promise<void>((resolve) => {
      putStarted = resolve;
    });
    const allowPut = new Promise<void>((resolve) => {
      releasePut = resolve;
    });
    const putInterruptBlobs = new Map<string, Uint8Array>();
    let putInterruptDeletes = 0;
    let putInterruptCommits = 0;
    const putInterruptObjectStore: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      putObject: (input) =>
        Effect.tryPromise({
          try: async () => {
            putStarted();
            await allowPut;
            putInterruptBlobs.set(
              `${input.bucket}:${input.objectKey}`,
              new Uint8Array(input.bytes),
            );
          },
          catch: () => new StorageUnavailable({ reason: "put failed" }),
        }),
      getObject: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
      deleteObject: (bucket, objectKey) =>
        Effect.sync(() => {
          putInterruptDeletes += 1;
          putInterruptBlobs.delete(`${bucket}:${objectKey}`);
        }),
    };
    const putInterruptUow: ArtefactUnitOfWorkService = {
      transaction: (_p, fn) =>
        fn({
          createUploadAddress: () => Effect.die("not used"),
          takeUploadTry: () => Effect.die("not used"),
          startUpload: () => Effect.die("not used"),
          closeUpload: () => Effect.die("not used"),
          preflightPublish: () => Effect.succeed({ _tag: "Ready" }),
          publishVersion: (input) =>
            Effect.sync(() => {
              putInterruptCommits += 1;
              return makeSnapshot(input.artefactId, input.versionId, {
                replayed: false,
              });
            }),
          resolveDownload: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          resolveHeldFile: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          listArtefacts: () =>
            Effect.succeed({ artefacts: [], hasMore: false, nextCursor: null }),
          getArtefact: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          revokeArtefact: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
          adminRevokeArtefact: () =>
            Effect.fail(new StorageUnavailable({ reason: "unused" })),
        }),
    };
    const putInterruptLayer = Layer.provideMerge(
      ArtefactServiceLive,
      Layer.mergeAll(
        Layer.succeed(ArtefactUnitOfWork, putInterruptUow),
        Layer.succeed(ArtefactObjectStore, putInterruptObjectStore),
        noPictures,
      ),
    );
    const putInterruptProgram = Effect.gen(function* () {
      const svc = yield* ArtefactService;
      const fiber = yield* Effect.forkChild(
        svc.publish(interruptCmdExit.value),
      );
      yield* Effect.promise(() => putEntered);
      const interruptFiber = yield* Effect.forkChild(Fiber.interrupt(fiber));
      yield* Effect.promise(async () => {
        await Bun.sleep(15);
        releasePut();
      });
      yield* Fiber.join(interruptFiber);
    }).pipe(
      Effect.provideService(ParticipantInvocation, {
        currentPrincipal: Effect.succeed(writePrincipal),
      }),
      Effect.provide(putInterruptLayer),
    );
    await Effect.runPromise(putInterruptProgram);
    expect(putInterruptCommits).toBe(1);
    expect(putInterruptDeletes).toBe(0);
    expect(putInterruptBlobs.size).toBe(1);

    const ambiguousBlobs = new Map<string, Uint8Array>();
    let ambiguousDeletes = 0;
    let ambiguousMode: "storage_timeout" | "already_exists" = "storage_timeout";
    const ambiguousStore: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      putObject: (input) =>
        ambiguousMode === "storage_timeout"
          ? Effect.suspend(() => {
              ambiguousBlobs.set(
                `${input.bucket}:${input.objectKey}`,
                new Uint8Array(input.bytes),
              );
              return Effect.fail(
                new StorageUnavailable({ reason: "storage put timed out" }),
              );
            })
          : Effect.fail(
              new ObjectAlreadyExists({
                bucket: input.bucket,
                objectKey: input.objectKey,
              }),
            ),
      getObject: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
      deleteObject: (bucket, objectKey) =>
        Effect.sync(() => {
          ambiguousDeletes += 1;
          ambiguousBlobs.delete(`${bucket}:${objectKey}`);
        }),
    };
    const ambiguousLayer = Layer.provideMerge(
      ArtefactServiceLive,
      Layer.mergeAll(
        Layer.succeed(ArtefactUnitOfWork, putInterruptUow),
        Layer.succeed(ArtefactObjectStore, ambiguousStore),
        noPictures,
      ),
    );
    const timeoutExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* ArtefactService;
        return yield* svc.publish(interruptCmdExit.value);
      }).pipe(
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(writePrincipal),
        }),
        Effect.provide(ambiguousLayer),
      ),
    );
    expect(Exit.isFailure(timeoutExit)).toBe(true);
    expect(ambiguousDeletes).toBe(1);
    expect(ambiguousBlobs.size).toBe(0);

    ambiguousMode = "already_exists";
    const existsExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* ArtefactService;
        return yield* svc.publish(interruptCmdExit.value);
      }).pipe(
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(writePrincipal),
        }),
        Effect.provide(ambiguousLayer),
      ),
    );
    expect(Exit.isFailure(existsExit)).toBe(true);
    expect(ambiguousDeletes).toBe(1);
  });

  test("[control:b12-scan-pipeline] classifies clean, quarantines and purges EICAR, fails terminal on SHA-256 mismatch, and retries transient Storage outage", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const artId = generateArtefactId();
    const cleanVerId = generateArtefactVersionId();
    const eicarVerId = generateArtefactVersionId();
    const corruptVerId = generateArtefactVersionId();
    const transientVerId = generateArtefactVersionId();

    const cleanBytes = Buffer.from("benign text", "utf8");
    const eicarBytes = Buffer.from(EICAR_STANDARD_TEST_STRING, "ascii");
    const corruptExpectedBytes = Buffer.from("expected bytes", "utf8");
    const corruptStoredBytes = Buffer.from("tampered bytes", "utf8");

    const fakeStore = makeFakeObjectStore();
    const keyOf = (verId: ArtefactVersionId) =>
      buildArtefactStorageObjectKey(wsId, artId, verId);
    fakeStore.blobs.set(`${ARTEFACT_BUCKET}:${keyOf(cleanVerId)}`, cleanBytes);
    fakeStore.blobs.set(`${ARTEFACT_BUCKET}:${keyOf(eicarVerId)}`, eicarBytes);
    fakeStore.blobs.set(
      `${ARTEFACT_BUCKET}:${keyOf(corruptVerId)}`,
      corruptStoredBytes,
    );
    fakeStore.blobs.set(
      `${ARTEFACT_BUCKET}:${keyOf(transientVerId)}`,
      cleanBytes,
    );

    const committedCommands: CompleteArtefactScanCommand[] = [];
    const markedDeleted: ArtefactVersionId[] = [];
    const claims = new Map<ArtefactVersionId, ClaimArtefactScanOutcome>([
      [
        cleanVerId,
        {
          kind: "claimed",
          claim: {
            artefactId: artId,
            versionNumber: 1,
            storageBucket: ARTEFACT_BUCKET,
            storageObjectKey: keyOf(cleanVerId),
            filename: "clean.txt",
            declaredMimeType: "text/plain",
            detectedMimeType: "text/plain",
            sizeBytes: cleanBytes.length,
            sha256: computeSha256Hex(cleanBytes),
            scanLeaseToken: randomUUID(),
            scanAttempt: 1,
          },
        },
      ],
      [
        eicarVerId,
        {
          kind: "claimed",
          claim: {
            artefactId: artId,
            versionNumber: 2,
            storageBucket: ARTEFACT_BUCKET,
            storageObjectKey: keyOf(eicarVerId),
            filename: "eicar.txt",
            declaredMimeType: "text/plain",
            detectedMimeType: "text/plain",
            sizeBytes: eicarBytes.length,
            sha256: computeSha256Hex(eicarBytes),
            scanLeaseToken: randomUUID(),
            scanAttempt: 1,
          },
        },
      ],
      [
        corruptVerId,
        {
          kind: "claimed",
          claim: {
            artefactId: artId,
            versionNumber: 3,
            storageBucket: ARTEFACT_BUCKET,
            storageObjectKey: keyOf(corruptVerId),
            filename: "corrupt.txt",
            declaredMimeType: "text/plain",
            detectedMimeType: "text/plain",
            sizeBytes: corruptExpectedBytes.length,
            sha256: computeSha256Hex(corruptExpectedBytes),
            scanLeaseToken: randomUUID(),
            scanAttempt: 1,
          },
        },
      ],
      [
        transientVerId,
        {
          kind: "claimed",
          claim: {
            artefactId: artId,
            versionNumber: 4,
            storageBucket: ARTEFACT_BUCKET,
            storageObjectKey: keyOf(transientVerId),
            filename: "transient.txt",
            declaredMimeType: "text/plain",
            detectedMimeType: "text/plain",
            sizeBytes: cleanBytes.length,
            sha256: computeSha256Hex(cleanBytes),
            scanLeaseToken: randomUUID(),
            scanAttempt: 1,
          },
        },
      ],
    ]);

    const scanUow: ArtefactScanUnitOfWorkService = {
      listDueWork: () => Effect.succeed([]),
      authorizeWorkerArtefactScan: (workspaceId, verId) =>
        Effect.promise(() =>
          authorizeWorkerArtefactScan(
            {
              async lookupArtefactVersionForWorker(ws, v) {
                return {
                  ok: true,
                  value: { workspaceId: ws, artefactVersionId: v },
                };
              },
            },
            workspaceId,
            verId,
          ),
        ).pipe(
          Effect.flatMap((res) =>
            res.ok
              ? Effect.succeed(res.value)
              : Effect.fail(
                  new Forbidden({ reason: res.error.reason ?? res.error._tag }),
                ),
          ),
        ),
      claimArtefactScan: (principal) =>
        Effect.succeed(
          claims.get(principal.artefactVersionId) ?? { kind: "not_found" },
        ),
      completeArtefactScan: (_principal, command) =>
        Effect.sync(() => {
          committedCommands.push(command);
          if (command.resultStatus === "retry") {
            return { kind: "requeued", scanStatus: "pending", scanAttempt: 1 };
          }
          return {
            kind: "committed",
            scanStatus: command.resultStatus,
            scanAttempt: 1,
          };
        }),
      lookupQuarantinedBlobForPurge: () =>
        Effect.succeed({ kind: "not_quarantined" }),
      markArtefactStorageDeleted: (principal) =>
        Effect.sync(() => {
          markedDeleted.push(principal.artefactVersionId);
          return { kind: "marked", storageDeletedAt: new Date() };
        }),
    };

    const layer = Layer.provideMerge(
      ArtefactScanServiceLive,
      Layer.mergeAll(
        Layer.succeed(ArtefactScanUnitOfWork, scanUow),
        Layer.succeed(ArtefactObjectStore, fakeStore.service),
        LocalMalwareScannerLive,
        Layer.succeed(
          ArtefactScanEnvironment,
          DEFAULT_ARTEFACT_SCAN_ENVIRONMENT,
        ),
      ),
    );

    const runScan = (verId: ArtefactVersionId) =>
      Effect.runPromise(
        Effect.gen(function* () {
          const svc = yield* ArtefactScanService;
          return yield* svc.scanVersion({
            workspaceId: wsId,
            artefactVersionId: verId,
          });
        }).pipe(Effect.provide(layer)),
      );

    expect(await runScan(cleanVerId)).toEqual({
      outcome: "committed",
      scanStatus: "clean",
      purgedQuarantinedBlob: false,
    });

    expect(await runScan(eicarVerId)).toEqual({
      outcome: "committed",
      scanStatus: "quarantined",
      purgedQuarantinedBlob: true,
    });
    expect(fakeStore.blobs.has(`${ARTEFACT_BUCKET}:${keyOf(eicarVerId)}`)).toBe(
      false,
    );
    expect(markedDeleted).toEqual([eicarVerId]);

    expect(await runScan(corruptVerId)).toEqual({
      outcome: "committed",
      scanStatus: "scan_failed",
      purgedQuarantinedBlob: false,
    });
    const corruptCmd = committedCommands.find(
      (c) => c.artefactVersionId === corruptVerId,
    );
    expect(corruptCmd?.resultStatus).toBe("scan_failed");
    expect(corruptCmd?.scanVerdict).toBe("SHA256_MISMATCH");

    fakeStore.setFailGet(true);
    expect(await runScan(transientVerId)).toEqual({
      outcome: "requeued",
      scanStatus: "pending",
      purgedQuarantinedBlob: false,
    });

    const invalidCommitUow: ArtefactScanUnitOfWorkService = {
      ...scanUow,
      completeArtefactScan: () =>
        Effect.succeed({
          kind: "invalid_input",
          scanStatus: null,
          scanAttempt: null,
        }),
    };
    const invalidCommitExit = await Effect.runPromiseExit(
      commitArtefactScan({
        kind: "commit",
        workspaceId: wsId,
        artefactVersionId: cleanVerId,
        leaseToken: randomUUID(),
        storageBucket: ARTEFACT_BUCKET,
        storageObjectKey: keyOf(cleanVerId),
        resultStatus: "clean",
        scanEngine: "custom-scanner",
        scanVerdict: "ok",
        retryDelaySeconds: 0,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(ArtefactScanUnitOfWork, invalidCommitUow),
            Layer.succeed(ArtefactObjectStore, fakeStore.service),
          ),
        ),
      ),
    );
    expect(Exit.isFailure(invalidCommitExit)).toBe(true);
    if (Exit.isFailure(invalidCommitExit)) {
      const fail = Cause.findFail(invalidCommitExit.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "StorageUnavailable",
      );
    }
  });
});
