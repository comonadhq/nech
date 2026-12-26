import { ContactBudget } from "../src";
import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authorizeWorkerHandoffExport,
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  parseConversationId,
  parseHandoffExportId,
  parseHandoffId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type HandoffId,
  type MachinePrincipal,
  type ParticipantId,
  type WorkspaceId,
} from "@nech/auth";
import {
  ARTEFACT_BUCKET,
  HANDOFF_SCHEMA_VERSION,
  MAX_ARTEFACT_STORAGE_BYTES,
  StorageUnavailable,
  buildArtefactStorageObjectKey,
  parseCreateHandoffCommand,
  readDeterministicZip,
  type HandoffSummarySnapshot,
  type HandoffTransitionSnapshot,
} from "@nech/domain";
import { COMMIT_OUTCOME_UNKNOWN } from "@nech/contracts";
import { Cause, Effect, Exit, Fiber, Layer } from "effect";
import {
  ArtefactObjectStore,
  DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
  HandoffExportEnvironment,
  HandoffExportService,
  HandoffExportServiceLive,
  HandoffExportUnitOfWork,
  HandoffService,
  HandoffServiceLive,
  HandoffUnitOfWork,
  ObjectNotFound,
  ObjectTooLarge,
  ParticipantInvocation,
  claimAndBuildHandoffExport,
  commitHandoffExport,
  handoffExportPipeline,
  sweepPendingHandoffExports,
  type ArtefactObjectStoreService,
  type ClaimHandoffExportOutcome,
  type CompleteHandoffExportCommand,
  type CompleteHandoffExportOutcome,
  type HandoffExportContextItem,
  type HandoffExportUnitOfWorkService,
  type HandoffRepository,
  type HandoffUnitOfWorkService,
  type LoadHandoffExportContextOutcome,
} from "../src";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

async function makeMachinePrincipal(
  workspaceId: string,
  participantId: string,
  scopes: readonly string[],
): Promise<MachinePrincipal> {
  const token = `nech_pat_ho_${randomUUID()}`;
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
    throw new Error("failed to build test machine principal");
  }
  return authed.value;
}

function makeSummary(
  workspaceId: WorkspaceId,
  handoffId: HandoffId,
  convId: ConversationId,
  senderId: ParticipantId,
  recipientId: ParticipantId,
): HandoffSummarySnapshot {
  const created = new Date("2026-12-13T00:00:00.000Z");
  return {
    id: handoffId,
    workspaceId,
    conversationId: convId,
    requestId: null,
    senderParticipantId: senderId,
    senderDisplayName: "Alice",
    recipientParticipantId: recipientId,
    recipientDisplayName: "Agent Bob",
    status: "open",
    title: "Release cutover handoff",
    objective: "Verify canary rollout and confirm metrics",
    summary: "All pre-flight tests are green.",
    expectedResult: "Written confirmation of production cutover",
    decisions: ["Use 10% canary"],
    constraints: ["No schema lock"],
    openQuestions: ["Any alerts on region eu-west?"],
    citations: [{ label: "ADR 0013", reference: "docs/adr/0013" }],
    resultSummary: null,
    originMessageId: must(parseMessageId(randomUUID())),
    latestMessageId: must(parseMessageId(randomUUID())),
    closedAt: null,
    createdAt: created,
    updatedAt: created,
  };
}

describe("B13 application HandoffService and uninterruptible export pipeline", () => {
  test("enforces handoffs scopes, rejects self-handoffs, denies machine adminCancel, and synthesizes manifest + HANDOFF.md", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const convId = must(parseConversationId(randomUUID()));
    const senderId = must(parseParticipantId(randomUUID()));
    const recipientId = must(parseParticipantId(randomUUID()));
    const handoffId = must(parseHandoffId(randomUUID()));
    const summary = makeSummary(wsId, handoffId, convId, senderId, recipientId);
    const createdAt = new Date("2026-12-13T00:00:00.000Z");

    const readOnlyPrincipal = await makeMachinePrincipal(wsId, senderId, [
      "handoffs:read",
    ]);
    const fullPrincipal = await makeMachinePrincipal(wsId, senderId, [
      "handoffs:read",
      "handoffs:write",
    ]);

    const repo: HandoffRepository = {
      createHandoff: () =>
        Effect.succeed({
          handoff: summary,
          originMessageId: must(parseMessageId(randomUUID())),
          messageSequence: 1n,
          outboxId: null,
          inboxCount: 1,
          replayed: false,
        }),
      listHandoffs: () =>
        Effect.succeed({
          handoffs: [summary],
          hasMore: false,
          nextCursor: null,
        }),
      getHandoff: () =>
        Effect.succeed({
          handoff: summary,
          returnConversation: {
            id: convId,
            kind: "public_channel",
            slug: "general",
            name: "General",
          },
          items: [
            {
              itemId: randomUUID(),
              position: 1,
              itemKind: "message",
              redacted: true,
              reason: "access_lost",
            },
          ],
          transitions: [],
          memories: [],
          exports: [],
        }),
      transitionHandoff: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
      adminCancelHandoff: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
      requestHandoffExport: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
      getHandoffExport: () =>
        Effect.fail(new StorageUnavailable({ reason: "unused" })),
    };

    const uowService: HandoffUnitOfWorkService = {
      transaction: (_principal, run) => run(repo),
    };
    const layer = Layer.provideMerge(
      HandoffServiceLive,
      Layer.merge(
        Layer.succeed(ContactBudget, {
          now: () => new Date(0),
          consume: () => Effect.die(new Error("unexpected contact charge")),
        }),
        Layer.succeed(HandoffUnitOfWork, uowService),
      ),
    );

    const createCmd = await Effect.runPromise(
      parseCreateHandoffCommand({
        conversationId: convId,
        recipientParticipantId: recipientId,
        title: summary.title,
        objective: summary.objective,
        summary: summary.summary,
        expectedResult: summary.expectedResult,
        idempotencyKey: `app-ho-${randomUUID()}`,
      }),
    );

    const missingWriteExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* HandoffService;
        return yield* svc.create(createCmd);
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(readOnlyPrincipal),
        }),
      ),
    );
    expect(Exit.isFailure(missingWriteExit)).toBe(true);
    if (Exit.isFailure(missingWriteExit)) {
      const f = Cause.findFail(missingWriteExit.cause);
      expect(f._tag).toBe("Success");
      if (f._tag === "Success") {
        expect(f.success.error._tag).toBe("Forbidden");
      }
    }

    const selfCmd = await Effect.runPromise(
      parseCreateHandoffCommand({
        conversationId: convId,
        recipientParticipantId: senderId,
        title: summary.title,
        objective: summary.objective,
        summary: summary.summary,
        expectedResult: summary.expectedResult,
        idempotencyKey: `app-ho-self-${randomUUID()}`,
      }),
    );
    const selfExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* HandoffService;
        return yield* svc.create(selfCmd);
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(fullPrincipal),
        }),
      ),
    );
    expect(Exit.isFailure(selfExit)).toBe(true);
    if (Exit.isFailure(selfExit)) {
      const f = Cause.findFail(selfExit.cause);
      expect(f._tag).toBe("Success");
      if (f._tag === "Success") {
        expect(f.success.error._tag).toBe("InvalidInput");
      }
    }

    const machineAdminCancel = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* HandoffService;
        return yield* svc.adminCancel({
          _tag: "AdminCancelHandoffCommand",
          handoffId,
          reason: "nope",
          idempotencyKey: must(parseIdempotencyKey(`ac-${randomUUID()}`)),
        });
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(fullPrincipal),
        }),
      ),
    );
    expect(Exit.isFailure(machineAdminCancel)).toBe(true);
    if (Exit.isFailure(machineAdminCancel)) {
      const f = Cause.findFail(machineAdminCancel.cause);
      expect(f._tag).toBe("Success");
      if (f._tag === "Success") {
        expect(f.success.error._tag).toBe("Forbidden");
      }
    }

    const detail = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* HandoffService;
        return yield* svc.get({ _tag: "GetHandoffQuery", handoffId });
      }).pipe(
        Effect.provide(layer),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(readOnlyPrincipal),
        }),
      ),
    );
    expect(detail.manifest.schemaVersion).toBe(HANDOFF_SCHEMA_VERSION);
    expect(detail.manifest.redactedItemCount).toBe(1);
    expect(detail.manifest.memories).toEqual([]);
    expect(detail.markdown).toContain(`# ${summary.title}`);
    expect(detail.markdown).toContain("[Redacted: `access_lost`]");
    expect(createdAt.toISOString()).toBe("2026-12-13T00:00:00.000Z");
  });

  test("[control:b13-deterministic-zip] [control:b13-export-pipeline] builds byte-identical deterministic ZIP archives, cleans up orphan blobs on stale lease or error, and protects Storage write + DB commit inside Effect.uninterruptible", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const convId = must(parseConversationId(randomUUID()));
    const senderId = must(parseParticipantId(randomUUID()));
    const recipientId = must(parseParticipantId(randomUUID()));
    const handoffId = must(parseHandoffId(randomUUID()));
    const exportId = must(parseHandoffExportId(randomUUID()));
    const artId = generateArtefactId();
    const verId = generateArtefactVersionId();
    const bundledBytes = Buffer.from(
      "deterministic evidence payload\n",
      "utf8",
    );
    const bundledSha = computeSha256Hex(bundledBytes);
    const bundledKey = buildArtefactStorageObjectKey(wsId, artId, verId);
    const summary = makeSummary(wsId, handoffId, convId, senderId, recipientId);
    const leaseToken = randomUUID();

    const makeWorkerPrincipal = async () => {
      const res = await authorizeWorkerHandoffExport(
        {
          async lookupHandoffExportForWorker(w, e) {
            if (w !== wsId || e !== exportId)
              return { ok: true, value: undefined };
            return {
              ok: true,
              value: {
                handoffExportId: exportId,
                workspaceId: wsId,
                handoffId,
                conversationId: convId,
                requestedByParticipantId: recipientId,
                status: "pending",
              },
            };
          },
        },
        wsId,
        exportId,
      );
      if (!res.ok) throw new Error("worker auth failed");
      return res.value;
    };

    const transitions: readonly HandoffTransitionSnapshot[] = [];
    const contextItems: readonly HandoffExportContextItem[] = [
      {
        itemId: "00000000-0000-4000-8000-000000000001",
        position: 1,
        itemKind: "message",
        redacted: true,
        reason: "access_lost",
      },
      {
        itemId: "00000000-0000-4000-8000-000000000002",
        position: 2,
        itemKind: "artefact_version",
        redacted: false,
        sourceConversationId: convId,
        artefactId: artId,
        artefactVersionId: verId,
        versionNumber: 1,
        title: "Checklist",
        filename: "checklist.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: bundledBytes.byteLength,
        sha256: bundledSha,
        storageBucket: ARTEFACT_BUCKET,
        storageObjectKey: bundledKey,
        note: "Signed off",
      },
    ];

    const storedObjects = new Map<string, Uint8Array>();
    storedObjects.set(bundledKey, bundledBytes);
    const deletedKeys: string[] = [];
    const completedCommands: CompleteHandoffExportCommand[] = [];
    let hasStorage = true;
    let completeOutcomeMode: "committed" | "stale_lease" | "db_error" =
      "committed";
    let putGate: {
      readonly onStarted: () => void;
      readonly release: Promise<void>;
    } | null = null;

    const objectStoreService: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      putObject: (input) =>
        Effect.promise(async () => {
          const gate = putGate;
          if (gate !== null) {
            gate.onStarted();
            await gate.release;
          }
          storedObjects.set(input.objectKey, new Uint8Array(input.bytes));
        }),
      getObject: (_bucket, objectKey, maxBytes) => {
        expect(maxBytes).toBe(MAX_ARTEFACT_STORAGE_BYTES);
        const bytes = storedObjects.get(objectKey);
        if (bytes === undefined) {
          return Effect.fail(
            new ObjectNotFound({ bucket: ARTEFACT_BUCKET, objectKey }),
          );
        }
        return Effect.succeed({
          bytes,
          contentType: "application/octet-stream",
        });
      },
      deleteObject: (_bucket, objectKey) => {
        deletedKeys.push(objectKey);
        storedObjects.delete(objectKey);
        return Effect.void;
      },
    };

    const makeUow = (): HandoffExportUnitOfWorkService => ({
      listDueExports: () =>
        Effect.succeed([
          {
            workspaceId: wsId,
            handoffExportId: exportId,
            handoffId,
            conversationId: convId,
            status: "pending",
          },
        ]),
      authorizeWorkerHandoffExport: () =>
        Effect.promise(() => makeWorkerPrincipal()),
      claimHandoffExport: (): Effect.Effect<
        ClaimHandoffExportOutcome,
        StorageUnavailable
      > =>
        Effect.succeed({
          kind: "claimed",
          claim: {
            exportId,
            handoffId,
            conversationId: convId,
            requestedByParticipantId: recipientId,
            leaseToken,
            attempt: 1,
          },
        }),
      loadHandoffExportContext: (): Effect.Effect<
        LoadHandoffExportContextOutcome,
        StorageUnavailable
      > =>
        Effect.succeed({
          kind: "ok",
          context: {
            handoff: summary,
            returnConversation: {
              id: convId,
              kind: "public_channel",
              slug: "general",
              name: "General",
            },
            items: contextItems,
            transitions,
            memories: [],
          },
        }),
      hasStorageFor: () => Effect.succeed(hasStorage),
      completeHandoffExport: (
        _principal,
        command,
      ): Effect.Effect<CompleteHandoffExportOutcome, StorageUnavailable> => {
        completedCommands.push(command);
        if (completeOutcomeMode === "db_error") {
          return Effect.fail(new StorageUnavailable({ reason: "db crashed" }));
        }
        if (completeOutcomeMode === "stale_lease") {
          return Effect.succeed({
            kind: "stale_lease",
            status: null,
            attempt: null,
            artefactId: null,
            artefactVersionId: null,
          });
        }
        return Effect.succeed({
          kind: "committed",
          status: command.resultStatus === "ready" ? "ready" : "failed",
          attempt: 1,
          artefactId: command.artefactId,
          artefactVersionId: command.versionId,
        });
      },
    });

    const baseLayer = Layer.mergeAll(
      Layer.succeed(HandoffExportUnitOfWork, makeUow()),
      Layer.succeed(ArtefactObjectStore, objectStoreService),
      Layer.succeed(
        HandoffExportEnvironment,
        DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
      ),
    );

    const dec1 = await Effect.runPromise(
      claimAndBuildHandoffExport({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(Effect.provide(baseLayer)),
    );
    const dec2 = await Effect.runPromise(
      claimAndBuildHandoffExport({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(Effect.provide(baseLayer)),
    );
    expect(dec1.kind).toBe("commit_ready");
    expect(dec2.kind).toBe("commit_ready");
    if (dec1.kind !== "commit_ready" || dec2.kind !== "commit_ready") return;
    expect(Buffer.compare(dec1.archiveBytes, dec2.archiveBytes)).toBe(0);
    expect(dec1.archiveSha256).toBe(dec2.archiveSha256);
    expect(dec1.manifestSha256).toBe(dec2.manifestSha256);
    expect(dec1.usedSourceConversationIds).toEqual([convId]);
    expect(dec1.usedMessagesRead).toBe(false);
    expect(dec1.usedArtefactsRead).toBe(true);

    const parsedZip = readDeterministicZip(dec1.archiveBytes);
    expect(parsedZip.ok).toBe(true);
    if (!parsedZip.ok) return;
    expect(parsedZip.value.map((e) => e.path)).toEqual([
      "HANDOFF.md",
      "files/02_checklist.txt",
      "manifest.json",
    ]);

    const storedBefore = storedObjects.size;
    hasStorage = false;
    const fullResult = await Effect.runPromise(
      commitHandoffExport(dec1).pipe(Effect.provide(baseLayer)),
    );
    hasStorage = true;
    expect(fullResult.outcome).toBe("failed");
    expect(completedCommands.at(-1)).toMatchObject({
      resultStatus: "failed",
      errorReason: "NECH_HAS_NO_SPACE_FOR_NEW_FILES",
    });
    expect(storedObjects.size).toBe(storedBefore);

    completeOutcomeMode = "stale_lease";
    const staleResult = await Effect.runPromise(
      commitHandoffExport(dec1).pipe(Effect.provide(baseLayer)),
    );
    expect(staleResult.outcome).toBe("stale_lease");
    expect(deletedKeys).toHaveLength(1);
    expect(storedObjects.size).toBe(1);

    completeOutcomeMode = "db_error";
    const dbErrExit = await Effect.runPromiseExit(
      commitHandoffExport(dec1).pipe(Effect.provide(baseLayer)),
    );
    expect(Exit.isFailure(dbErrExit)).toBe(true);
    expect(deletedKeys).toHaveLength(2);
    expect(storedObjects.size).toBe(1);

    completeOutcomeMode = "committed";
    let resolvePutStarted: () => void = () => {};
    let resolvePutRelease: () => void = () => {};
    const putStarted = new Promise<void>((resolve) => {
      resolvePutStarted = resolve;
    });
    const putRelease = new Promise<void>((resolve) => {
      resolvePutRelease = resolve;
    });
    putGate = { onStarted: resolvePutStarted, release: putRelease };
    const fiber = Effect.runFork(
      handoffExportPipeline({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(Effect.provide(baseLayer)),
    );
    await putStarted;
    const interruptDone = Effect.runPromise(Fiber.interrupt(fiber));
    resolvePutRelease();
    await interruptDone;
    putGate = null;
    expect(completedCommands[completedCommands.length - 1]?.resultStatus).toBe(
      "ready",
    );
    expect(
      completedCommands[completedCommands.length - 1]
        ?.usedSourceConversationIds,
    ).toEqual([convId]);
    expect(storedObjects.size).toBe(2);

    const readyEvents: { workspaceId: string; artefactVersionId: string }[] =
      [];
    const sweepLayer = Layer.provideMerge(HandoffExportServiceLive, baseLayer);
    const sweepRes = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* HandoffExportService;
        return yield* svc.sweep({
          onExportReady: (evt) => {
            readyEvents.push(evt);
          },
        });
      }).pipe(Effect.provide(sweepLayer)),
    );
    expect(sweepRes.ready).toBe(1);
    expect(readyEvents).toHaveLength(1);
    expect(readyEvents[0]?.workspaceId).toBe(wsId);

    const oversizedStore: ArtefactObjectStoreService = {
      ...objectStoreService,
      getObject: () =>
        Effect.fail(
          new ObjectTooLarge({ maxBytes: MAX_ARTEFACT_STORAGE_BYTES }),
        ),
    };
    const tooLargeDec = await Effect.runPromise(
      claimAndBuildHandoffExport({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(HandoffExportUnitOfWork, makeUow()),
            Layer.succeed(ArtefactObjectStore, oversizedStore),
            Layer.succeed(
              HandoffExportEnvironment,
              DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
            ),
          ),
        ),
      ),
    );
    expect(tooLargeDec.kind).toBe("commit_failure");
    if (tooLargeDec.kind === "commit_failure") {
      expect(tooLargeDec.resultStatus).toBe("failed");
      expect(tooLargeDec.errorReason).toBe("BUNDLED_ARTEFACT_EXCEEDS_LIMIT");
    }

    const directSweep = await Effect.runPromise(
      sweepPendingHandoffExports({ pageSize: 10, budgetMs: 5_000 }).pipe(
        Effect.provide(baseLayer),
      ),
    );
    expect(directSweep.ready).toBe(1);
  });

  test("deflates export artefacts incrementally, aborts incompressible inputs once compressed bytes exceed 100 MiB, and still builds compressible >100 MiB archives", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const convId = must(parseConversationId(randomUUID()));
    const senderId = must(parseParticipantId(randomUUID()));
    const recipientId = must(parseParticipantId(randomUUID()));
    const handoffId = must(parseHandoffId(randomUUID()));
    const exportId = must(parseHandoffExportId(randomUUID()));
    const leaseToken = randomUUID();
    const now = new Date("2026-12-08T12:00:00.000Z");

    const summary: HandoffSummarySnapshot = {
      id: handoffId,
      workspaceId: wsId,
      conversationId: convId,
      requestId: null,
      senderParticipantId: senderId,
      senderDisplayName: "Alice",
      recipientParticipantId: recipientId,
      recipientDisplayName: "Bob",
      status: "open",
      title: "Bounded Memory Export",
      objective: "Bound compressed ZIP size incrementally",
      summary: "Summary",
      expectedResult: "Bounded memory",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      resultSummary: null,
      originMessageId: null,
      latestMessageId: null,
      closedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    const makeWorkerPrincipal = async () => {
      const res = await authorizeWorkerHandoffExport(
        {
          lookupHandoffExportForWorker: async () => ({
            ok: true,
            value: {
              workspaceId: wsId,
              handoffExportId: exportId,
              handoffId,
              conversationId: convId,
              requestedByParticipantId: recipientId,
              status: "pending",
            },
          }),
        },
        wsId,
        exportId,
      );
      if (!res.ok) throw new Error("worker auth failed");
      return res.value;
    };

    const chunkSize = 25 * 1024 * 1024;
    const randomChunk = new Uint8Array(chunkSize);
    const view = new Uint32Array(randomChunk.buffer);
    let seed = 0x12345678;
    for (let i = 0; i < view.length; i += 1) {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      view[i] = seed >>> 0;
    }
    const randomSha = computeSha256Hex(randomChunk);

    const incompressibleItems: HandoffExportContextItem[] = Array.from(
      { length: 10 },
      (_, idx) => {
        const artId = generateArtefactId();
        const verId = generateArtefactVersionId();
        return {
          itemId: randomUUID(),
          position: idx + 1,
          itemKind: "artefact_version",
          redacted: false,
          sourceConversationId: convId,
          artefactId: artId,
          artefactVersionId: verId,
          versionNumber: 1,
          title: `Random ${idx + 1}`,
          filename: `random-${idx + 1}.bin`,
          declaredMimeType: "application/octet-stream",
          detectedMimeType: "application/octet-stream",
          sizeBytes: randomChunk.byteLength,
          sha256: randomSha,
          storageBucket: ARTEFACT_BUCKET,
          storageObjectKey: buildArtefactStorageObjectKey(wsId, artId, verId),
          note: null,
        };
      },
    );

    let incompressibleFetches = 0;
    const makeUow = (
      items: readonly HandoffExportContextItem[],
    ): HandoffExportUnitOfWorkService => ({
      listDueExports: () => Effect.succeed([]),
      authorizeWorkerHandoffExport: () => Effect.promise(makeWorkerPrincipal),
      claimHandoffExport: () =>
        Effect.succeed({
          kind: "claimed",
          claim: {
            exportId,
            handoffId,
            conversationId: convId,
            requestedByParticipantId: recipientId,
            leaseToken,
            attempt: 1,
          },
        }),
      loadHandoffExportContext: () =>
        Effect.succeed({
          kind: "ok",
          context: {
            handoff: summary,
            returnConversation: {
              id: convId,
              kind: "public_channel",
              slug: "general",
              name: "General",
            },
            items,
            transitions: [],
            memories: [],
          },
        }),
      hasStorageFor: () => Effect.succeed(true),
      completeHandoffExport: (_principal, command) =>
        Effect.succeed({
          kind: "committed",
          status: command.resultStatus === "ready" ? "ready" : "failed",
          attempt: 1,
          artefactId: command.artefactId,
          artefactVersionId: command.versionId,
        }),
    });

    const incompressibleStore: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void,
      getObject: () => {
        incompressibleFetches += 1;
        return Effect.succeed({
          bytes: randomChunk,
          contentType: "application/octet-stream",
        });
      },
    };

    const oversizedRes = await Effect.runPromise(
      claimAndBuildHandoffExport({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(
              HandoffExportUnitOfWork,
              makeUow(incompressibleItems),
            ),
            Layer.succeed(ArtefactObjectStore, incompressibleStore),
            Layer.succeed(
              HandoffExportEnvironment,
              DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
            ),
          ),
        ),
      ),
    );
    expect(oversizedRes.kind).toBe("commit_failure");
    if (oversizedRes.kind === "commit_failure") {
      expect(oversizedRes.resultStatus).toBe("failed");
      expect(oversizedRes.errorReason).toContain(
        String(MAX_ARTEFACT_STORAGE_BYTES),
      );
    }
    expect(incompressibleFetches).toBe(4);

    const compressibleChunk = new Uint8Array(chunkSize);
    const compressibleSha = computeSha256Hex(compressibleChunk);
    const compressibleItems: HandoffExportContextItem[] = Array.from(
      { length: 5 },
      (_, idx) => {
        const artId = generateArtefactId();
        const verId = generateArtefactVersionId();
        return {
          itemId: randomUUID(),
          position: idx + 1,
          itemKind: "artefact_version",
          redacted: false,
          sourceConversationId: convId,
          artefactId: artId,
          artefactVersionId: verId,
          versionNumber: 1,
          title: `Zeros ${idx + 1}`,
          filename: `zeros-${idx + 1}.bin`,
          declaredMimeType: "application/octet-stream",
          detectedMimeType: "application/octet-stream",
          sizeBytes: compressibleChunk.byteLength,
          sha256: compressibleSha,
          storageBucket: ARTEFACT_BUCKET,
          storageObjectKey: buildArtefactStorageObjectKey(wsId, artId, verId),
          note: null,
        };
      },
    );

    let compressibleFetches = 0;
    const compressibleStore: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      putObject: () => Effect.void,
      deleteObject: () => Effect.void,
      getObject: () => {
        compressibleFetches += 1;
        return Effect.succeed({
          bytes: compressibleChunk,
          contentType: "application/octet-stream",
        });
      },
    };

    const compressibleRes = await Effect.runPromise(
      claimAndBuildHandoffExport({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            Layer.succeed(HandoffExportUnitOfWork, makeUow(compressibleItems)),
            Layer.succeed(ArtefactObjectStore, compressibleStore),
            Layer.succeed(
              HandoffExportEnvironment,
              DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
            ),
          ),
        ),
      ),
    );
    expect(compressibleFetches).toBe(5);
    expect(compressibleRes.kind).toBe("commit_ready");
    if (compressibleRes.kind === "commit_ready") {
      expect(compressibleRes.archiveSizeBytes).toBeLessThan(1_000_000);
    }
  });

  test("enforces one aggregate time budget across sequential Storage fetches, upload, and sweep runs", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const convId = must(parseConversationId(randomUUID()));
    const senderId = must(parseParticipantId(randomUUID()));
    const recipientId = must(parseParticipantId(randomUUID()));
    const handoffId = must(parseHandoffId(randomUUID()));
    const exportId = must(parseHandoffExportId(randomUUID()));
    const leaseToken = randomUUID();
    const nowDate = new Date("2026-12-08T12:00:00.000Z");

    const payloadBytes = Buffer.from("slow-object-bytes", "utf8");
    const payloadSha = computeSha256Hex(payloadBytes);

    const summary: HandoffSummarySnapshot = {
      id: handoffId,
      workspaceId: wsId,
      conversationId: convId,
      requestId: null,
      senderParticipantId: senderId,
      senderDisplayName: "Alice",
      recipientParticipantId: recipientId,
      recipientDisplayName: "Bob",
      status: "open",
      title: "Budgeted Export",
      objective: "Stay within worker lifetime",
      summary: "Summary",
      expectedResult: "Bounded aggregate duration",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      resultSummary: null,
      originMessageId: null,
      latestMessageId: null,
      closedAt: null,
      createdAt: nowDate,
      updatedAt: nowDate,
    };

    const items: HandoffExportContextItem[] = Array.from(
      { length: 3 },
      (_, idx) => {
        const artId = generateArtefactId();
        const verId = generateArtefactVersionId();
        return {
          itemId: randomUUID(),
          position: idx + 1,
          itemKind: "artefact_version",
          redacted: false,
          sourceConversationId: convId,
          artefactId: artId,
          artefactVersionId: verId,
          versionNumber: 1,
          title: `Slow ${idx + 1}`,
          filename: `slow-${idx + 1}.txt`,
          declaredMimeType: "text/plain",
          detectedMimeType: "text/plain",
          sizeBytes: payloadBytes.byteLength,
          sha256: payloadSha,
          storageBucket: ARTEFACT_BUCKET,
          storageObjectKey: buildArtefactStorageObjectKey(wsId, artId, verId),
          note: null,
        };
      },
    );

    const makeWorkerPrincipal = async () => {
      const res = await authorizeWorkerHandoffExport(
        {
          lookupHandoffExportForWorker: async () => ({
            ok: true,
            value: {
              workspaceId: wsId,
              handoffExportId: exportId,
              handoffId,
              conversationId: convId,
              requestedByParticipantId: recipientId,
              status: "pending",
            },
          }),
        },
        wsId,
        exportId,
      );
      if (!res.ok) throw new Error("worker auth failed");
      return res.value;
    };

    let fakeNowMs = 1_000_000;
    const observedGetTimeouts: (number | undefined)[] = [];
    const observedPutTimeouts: (number | undefined)[] = [];
    let fetchCount = 0;

    const uowService: HandoffExportUnitOfWorkService = {
      listDueExports: () =>
        Effect.succeed([
          {
            workspaceId: wsId,
            handoffExportId: exportId,
            handoffId,
            conversationId: convId,
            status: "pending",
          },
        ]),
      authorizeWorkerHandoffExport: () => Effect.promise(makeWorkerPrincipal),
      claimHandoffExport: () =>
        Effect.succeed({
          kind: "claimed",
          claim: {
            exportId,
            handoffId,
            conversationId: convId,
            requestedByParticipantId: recipientId,
            leaseToken,
            attempt: 1,
          },
        }),
      loadHandoffExportContext: () =>
        Effect.succeed({
          kind: "ok",
          context: {
            handoff: summary,
            returnConversation: {
              id: convId,
              kind: "public_channel",
              slug: "general",
              name: "General",
            },
            items,
            transitions: [],
            memories: [],
          },
        }),
      hasStorageFor: () => Effect.succeed(true),
      completeHandoffExport: (_principal, command) =>
        Effect.succeed({
          kind: command.resultStatus === "retry" ? "requeued" : "committed",
          status:
            command.resultStatus === "ready"
              ? "ready"
              : command.resultStatus === "retry"
                ? "pending"
                : "failed",
          attempt: 1,
          artefactId: command.artefactId,
          artefactVersionId: command.versionId,
        }),
    };

    const slowStore: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      putObject: (input) => {
        observedPutTimeouts.push(
          "timeoutMs" in input && typeof input.timeoutMs === "number"
            ? input.timeoutMs
            : undefined,
        );
        return Effect.void;
      },
      deleteObject: () => Effect.void,
      getObject: (
        _bucket,
        _key,
        _maxBytes,
        options?: { readonly timeoutMs?: number | undefined },
      ) => {
        fetchCount += 1;
        observedGetTimeouts.push(options?.timeoutMs);
        fakeNowMs += fetchCount === 1 ? 35_000 : 15_000;
        return Effect.succeed({
          bytes: payloadBytes,
          contentType: "text/plain",
        });
      },
    };

    const slowEnvLayer = Layer.mergeAll(
      Layer.succeed(HandoffExportUnitOfWork, uowService),
      Layer.succeed(ArtefactObjectStore, slowStore),
      Layer.succeed(HandoffExportEnvironment, {
        ...DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
        nowMs: () => fakeNowMs,
        defaultBudgetMs: 45_000,
      }),
    );

    const decision = await Effect.runPromise(
      claimAndBuildHandoffExport({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(Effect.provide(slowEnvLayer)),
    );
    expect(fetchCount).toBe(2);
    expect(observedGetTimeouts).toEqual([45_000, 10_000]);
    expect(decision.kind).toBe("commit_failure");
    if (decision.kind === "commit_failure") {
      expect(decision.resultStatus).toBe("retry");
      expect(decision.errorReason).toBe("EXPORT_TIME_BUDGET_EXCEEDED");
    }

    fakeNowMs = 2_000_000;
    fetchCount = 0;
    observedGetTimeouts.length = 0;
    observedPutTimeouts.length = 0;

    let sweepCalls = 0;
    const sweepUow: HandoffExportUnitOfWorkService = {
      ...uowService,
      listDueExports: () => {
        sweepCalls += 1;
        if (sweepCalls > 1) return Effect.succeed([]);
        return uowService.listDueExports({ limit: 10 });
      },
    };
    const fastStore: ArtefactObjectStoreService = {
      ...slowStore,
      getObject: (
        _bucket,
        _key,
        _maxBytes,
        options?: { readonly timeoutMs?: number | undefined },
      ) => {
        observedGetTimeouts.push(options?.timeoutMs);
        fakeNowMs += 2_000;
        return Effect.succeed({
          bytes: payloadBytes,
          contentType: "text/plain",
        });
      },
    };
    const sweepLayer = Layer.mergeAll(
      Layer.succeed(HandoffExportUnitOfWork, sweepUow),
      Layer.succeed(ArtefactObjectStore, fastStore),
      Layer.succeed(HandoffExportEnvironment, {
        ...DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
        nowMs: () => fakeNowMs,
        defaultBudgetMs: 45_000,
      }),
    );

    const sweepRes = await Effect.runPromise(
      sweepPendingHandoffExports({ budgetMs: 12_000 }).pipe(
        Effect.provide(sweepLayer),
      ),
    );
    expect(sweepRes.ready).toBe(1);
    expect(observedGetTimeouts).toEqual([12_000, 10_000, 8_000]);
    expect(observedPutTimeouts).toEqual([6_000]);

    const observedDeleteTimeouts: (number | undefined)[] = [];
    let cleanupClockMs = 3_000_000;
    const uploadTimeoutStore: ArtefactObjectStoreService = {
      ensurePrivateBucket: () => Effect.void,
      getObject: () =>
        Effect.succeed({
          bytes: payloadBytes,
          contentType: "text/plain",
        }),
      putObject: () => {
        cleanupClockMs = 3_045_000;
        return Effect.fail(
          new StorageUnavailable({ reason: "upload timed out at budget edge" }),
        );
      },
      deleteObject: (
        _bucket,
        _key,
        options?: { readonly timeoutMs?: number | undefined },
      ) => {
        observedDeleteTimeouts.push(options?.timeoutMs);
        return Effect.void;
      },
    };
    const cleanupEnvLayer = Layer.mergeAll(
      Layer.succeed(HandoffExportUnitOfWork, uowService),
      Layer.succeed(ArtefactObjectStore, uploadTimeoutStore),
      Layer.succeed(HandoffExportEnvironment, {
        ...DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
        nowMs: () => cleanupClockMs,
        defaultBudgetMs: 45_000,
      }),
    );

    const uploadFailRes = await Effect.runPromise(
      handoffExportPipeline({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(Effect.provide(cleanupEnvLayer)),
    );
    expect(uploadFailRes.outcome).toBe("requeued");
    expect(observedDeleteTimeouts).toEqual([5_000]);

    observedDeleteTimeouts.length = 0;
    cleanupClockMs = 4_000_000;
    const exhaustedCleanupStore: ArtefactObjectStoreService = {
      ...uploadTimeoutStore,
      putObject: () => {
        cleanupClockMs = 4_050_000;
        return Effect.fail(
          new StorageUnavailable({ reason: "upload stalled past cleanup cap" }),
        );
      },
    };
    const exhaustedCleanupLayer = Layer.mergeAll(
      Layer.succeed(HandoffExportUnitOfWork, uowService),
      Layer.succeed(ArtefactObjectStore, exhaustedCleanupStore),
      Layer.succeed(HandoffExportEnvironment, {
        ...DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
        nowMs: () => cleanupClockMs,
        defaultBudgetMs: 45_000,
      }),
    );
    const exhaustedRes = await Effect.runPromise(
      handoffExportPipeline({
        workspaceId: wsId,
        handoffExportId: exportId,
      }).pipe(Effect.provide(exhaustedCleanupLayer)),
    );
    expect(exhaustedRes.outcome).toBe("requeued");
    expect(observedDeleteTimeouts).toEqual([]);

    for (const [reason, deletes] of [
      ["the database refused the row", 1],
      [COMMIT_OUTCOME_UNKNOWN, 0],
    ] as const) {
      observedDeleteTimeouts.length = 0;
      const lostCommitLayer = Layer.mergeAll(
        Layer.succeed(HandoffExportUnitOfWork, {
          ...uowService,
          hasStorageFor: () => Effect.succeed(true),
          completeHandoffExport: () =>
            Effect.fail(new StorageUnavailable({ reason })),
        }),
        Layer.succeed(ArtefactObjectStore, {
          ...uploadTimeoutStore,
          putObject: () => Effect.void,
        }),
        Layer.succeed(HandoffExportEnvironment, {
          ...DEFAULT_HANDOFF_EXPORT_ENVIRONMENT,
          nowMs: () => 5_000_000,
          defaultBudgetMs: 45_000,
        }),
      );
      const exit = await Effect.runPromiseExit(
        handoffExportPipeline({
          workspaceId: wsId,
          handoffExportId: exportId,
        }).pipe(Effect.provide(lostCommitLayer)),
      );
      expect(Exit.isFailure(exit)).toBe(true);
      expect({ reason, deletes: observedDeleteTimeouts.length }).toEqual({
        reason,
        deletes,
      });
    }
  });
});
