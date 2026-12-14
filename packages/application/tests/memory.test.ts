import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseMemoryId,
  parseMessageId,
  parseParticipantId,
  parseUserId,
  parseWorkspaceId,
  type HumanPrincipal,
  type MachinePrincipal,
  type MemoryId,
  type MessageId,
} from "@nech/auth";
import {
  Conflict,
  Forbidden,
  HumanConfirmationRequired,
  InvalidInput,
  MessageUnavailable,
  StorageUnavailable,
  type ExtractMemoriesResult,
  type MemoryVersionSnapshot,
} from "@nech/domain";
import { Effect, Layer } from "effect";
import {
  AiModel,
  AiModelFailure,
  AiPolicy,
  DEFAULT_AI_POLICY,
  InternalAiLive,
  OfflineAiModelLive,
  type AiModelService,
} from "../src/ai";
import {
  MemoryService,
  MemoryServiceLive,
  MemoryUnitOfWork,
  SemanticSearchPort,
  type FindMemoryExtractionOutcome,
  type RecordMemoryExtractionInput,
  type SemanticSearchPortService,
} from "../src/memory";
import { ParticipantInvocation } from "../src/messaging";

function must<T>(
  res:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!res.ok) throw new Error(res.error);
  return res.value;
}

const wsId = must(parseWorkspaceId(randomUUID()));
const convId = must(parseConversationId(randomUUID()));
const humanPartId = must(parseParticipantId(randomUUID()));
const agentPartId = must(parseParticipantId(randomUUID()));
const humanUserId = must(parseUserId(randomUUID()));

async function makeHumanPrincipal(): Promise<HumanPrincipal> {
  const res = await authenticateHumanJwt(
    {
      async verify() {
        return {
          ok: true,
          value: { userId: humanUserId },
        };
      },
    },
    {
      async consumeContactBudget() {
        return { ok: true, value: { _tag: "Allowed" } };
      },
      async lookupCredentialByHash() {
        return { ok: true, value: undefined };
      },
      async lookupOAuthAccessCredentialByHash() {
        return { ok: true, value: undefined };
      },
      async lookupHumanParticipant() {
        return {
          ok: true,
          value: {
            workspaceId: wsId,
            participantId: humanPartId,
            userId: humanUserId,
            role: "owner",
            revokedAt: null,
          },
        };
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
    "test-human-jwt",
    wsId,
  );
  if (!res.ok) throw new Error(res.error.reason);
  return res.value;
}

async function makeAgentPrincipal(
  scopes: readonly string[] = ["memory:read", "memory:write", "messages:read"],
): Promise<MachinePrincipal> {
  const token = `nech_pat_mem_${randomUUID()}`;
  const res = await authenticateBearerToken(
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
            workspaceId: wsId,
            participantId: agentPartId,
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
    wsId,
  );
  if (!res.ok || res.value.kind !== "machine") {
    throw new Error("failed to build test machine principal");
  }
  return res.value;
}

const humanPrincipal = await makeHumanPrincipal();
const agentPrincipal = await makeAgentPrincipal();

function buildProposedSnapshot(
  input: RecordMemoryExtractionInput,
  cand: RecordMemoryExtractionInput["candidates"][number],
): MemoryVersionSnapshot {
  const id: MemoryId = must(parseMemoryId(randomUUID()));
  const nowIso = "2026-12-15T12:00:00.000Z";
  return {
    id,
    workspaceId: wsId,
    anchor:
      input.scope === "personal"
        ? { _tag: "personal", ownerParticipantId: humanPartId }
        : { _tag: "conversation", conversationId: input.conversationId },
    kind: cand.kind,
    origin: "ai_extracted",
    replacesMemoryId: cand.replacesMemoryId,
    recordCreatedAt: nowIso,
    version: 1,
    status: "proposed",
    content: {
      title: cand.title,
      summary: cand.summary,
      body: cand.body,
      tags: cand.tags,
      knowledgeDomains: cand.knowledgeDomains,
    },
    confirmedByParticipantId: null,
    confirmedAt: null,
    supersededByMemoryId: null,
    authorParticipantId: humanPartId,
    versionCreatedAt: nowIso,
  };
}

function makeFakeMemoryLayer(options: {
  readonly model?: AiModelService | undefined;
  readonly searchImpl?: SemanticSearchPortService["searchMemories"] | undefined;
  readonly findOutcome?:
    | ((
        key: string,
      ) => Effect.Effect<
        FindMemoryExtractionOutcome,
        MessageUnavailable | Conflict
      >)
    | undefined;
  readonly failTx2WithMessagesChanged?: boolean | undefined;
}) {
  const storedReceipts = new Map<string, ExtractMemoriesResult>();
  const recordedInputs: RecordMemoryExtractionInput[] = [];

  const uowLayer = Layer.succeed(MemoryUnitOfWork, {
    transaction: (_principal, run) =>
      run({
        createMemory: () =>
          Effect.fail(new StorageUnavailable({ reason: "unused" })),
        transitionMemory: () =>
          Effect.fail(new StorageUnavailable({ reason: "unused" })),
        getMemory: () =>
          Effect.fail(new StorageUnavailable({ reason: "unused" })),
        listMemories: () =>
          Effect.fail(new StorageUnavailable({ reason: "unused" })),
        listMemoryVersions: () =>
          Effect.fail(new StorageUnavailable({ reason: "unused" })),
        listMemoryConflicts: () =>
          Effect.fail(new StorageUnavailable({ reason: "unused" })),
        findMemoryExtraction: (command) => {
          const cached = storedReceipts.get(command.idempotencyKey);
          if (cached !== undefined) {
            return Effect.succeed({
              kind: "replayed" as const,
              receipt: { ...cached, replayed: true },
            });
          }
          if (options.findOutcome !== undefined) {
            return options.findOutcome(command.idempotencyKey);
          }
          return Effect.succeed({
            kind: "loaded" as const,
            captured: command.messageIds.map((messageId) => ({
              messageId,
              revision: 1,
            })),
            messages: command.messageIds.map((id) => ({
              id,
              authorKind: "human" as const,
              postedAt: "2026-12-15T12:00:00.000Z",
              text: "Never run backups",
            })),
          });
        },
        recordMemoryExtraction: (input) => {
          if (options.failTx2WithMessagesChanged === true) {
            return Effect.fail(
              new Conflict({
                reason: "input messages changed during extraction",
              }),
            );
          }
          recordedInputs.push(input);
          const records = input.candidates.map((cand) =>
            buildProposedSnapshot(input, cand),
          );
          const extraction =
            input.extractionUsage.status === "ok"
              ? {
                  _tag: "Completed" as const,
                  usage: {
                    operation: "memory.extract_candidates" as const,
                    promptVersion: input.extractionUsage.promptVersion,
                    promptSha256: input.extractionUsage.promptSha256,
                    provider: input.extractionUsage.provider,
                    model: input.extractionUsage.model,
                    inputTokens: input.extractionUsage.inputTokens,
                    outputTokens: input.extractionUsage.outputTokens,
                    latencyMs: input.extractionUsage.latencyMs,
                  },
                }
              : {
                  _tag: "FellBack" as const,
                  errorCode:
                    input.extractionUsage.errorCode ??
                    ("provider_error" as const),
                  usage: {
                    operation: "memory.extract_candidates" as const,
                    promptVersion: input.extractionUsage.promptVersion,
                    promptSha256: input.extractionUsage.promptSha256,
                    provider: input.extractionUsage.provider,
                    model: input.extractionUsage.model,
                    inputTokens: input.extractionUsage.inputTokens,
                    outputTokens: input.extractionUsage.outputTokens,
                    latencyMs: input.extractionUsage.latencyMs,
                  },
                };
          const conflictDetection =
            input.detectionUsage === null
              ? { _tag: "NotRun" as const }
              : input.detectionUsage.status === "ok"
                ? {
                    _tag: "Completed" as const,
                    usage: {
                      operation: "memory.detect_conflicts" as const,
                      promptVersion: input.detectionUsage.promptVersion,
                      promptSha256: input.detectionUsage.promptSha256,
                      provider: input.detectionUsage.provider,
                      model: input.detectionUsage.model,
                      inputTokens: input.detectionUsage.inputTokens,
                      outputTokens: input.detectionUsage.outputTokens,
                      latencyMs: input.detectionUsage.latencyMs,
                    },
                  }
                : {
                    _tag: "FellBack" as const,
                    errorCode:
                      input.detectionUsage.errorCode ??
                      ("provider_error" as const),
                    usage: {
                      operation: "memory.detect_conflicts" as const,
                      promptVersion: input.detectionUsage.promptVersion,
                      promptSha256: input.detectionUsage.promptSha256,
                      provider: input.detectionUsage.provider,
                      model: input.detectionUsage.model,
                      inputTokens: input.detectionUsage.inputTokens,
                      outputTokens: input.detectionUsage.outputTokens,
                      latencyMs: input.detectionUsage.latencyMs,
                    },
                  };
          const receipt: ExtractMemoriesResult = {
            records,
            extraction,
            conflictDetection,
            replayed: false,
          };
          storedReceipts.set(input.idempotencyKey, receipt);
          return Effect.succeed(receipt);
        },
      }),
  });

  const searchLayer = Layer.succeed(SemanticSearchPort, {
    capabilities: { modes: ["fts"], vectorEnabled: false },
    searchMemories:
      options.searchImpl ??
      (() => Effect.succeed({ hits: [], nextCursor: null })),
  });

  const aiLayer = Layer.provide(
    InternalAiLive,
    Layer.merge(
      options.model !== undefined
        ? Layer.succeed(AiModel, options.model)
        : OfflineAiModelLive,
      Layer.succeed(AiPolicy, DEFAULT_AI_POLICY),
    ),
  );

  const serviceLayer = Layer.provideMerge(
    MemoryServiceLive,
    Layer.mergeAll(uowLayer, searchLayer, aiLayer),
  );

  return { serviceLayer, recordedInputs, storedReceipts };
}

describe("MemoryService extraction orchestration and SemanticSearchPort", () => {
  test("[control:b15-semantic-port] [control:b15-extract-proposed] replay skips model, fallbacks commit receipts, proposals stay proposed, machine personal refused, and messages_changed writes zero rows", async () => {
    const m1: MessageId = must(parseMessageId(randomUUID()));
    const key1 = must(parseIdempotencyKey(`ext-replay-${randomUUID()}`));
    let modelCalls = 0;

    const countingModel: AiModelService = {
      provider: "counting-offline",
      model: "v1",
      generate: (req) => {
        modelCalls += 1;
        if (req.promptId === "memory.extract_candidates") {
          return Effect.succeed({
            output: {
              candidates: [
                {
                  kind: "instruction",
                  content: {
                    title: "Never run backups",
                    summary: null,
                    body: "Never run backups",
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
              ],
            },
            inputTokens: 12,
            outputTokens: 8,
          });
        }
        return Effect.succeed({
          output: { findings: [] },
          inputTokens: 9,
          outputTokens: 2,
        });
      },
    };

    const { serviceLayer, recordedInputs } = makeFakeMemoryLayer({
      model: countingModel,
    });
    const invHuman = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(humanPrincipal),
    });
    const invAgent = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(agentPrincipal),
    });

    const caps = await Effect.runPromise(
      Effect.gen(function* () {
        const port = yield* SemanticSearchPort;
        return port.capabilities;
      }).pipe(Effect.provide(serviceLayer)),
    );
    expect(caps).toEqual({ modes: ["fts"], vectorEnabled: false });

    const first = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: key1,
        });
      }).pipe(Effect.provide(Layer.merge(serviceLayer, invHuman))),
    );
    expect(first.replayed).toBe(false);
    expect(first.records).toHaveLength(1);
    expect(first.records[0]?.status).toBe("proposed");
    expect(first.records[0]?.origin).toBe("ai_extracted");
    expect(first.extraction._tag).toBe("Completed");
    expect(first.conflictDetection._tag).toBe("Completed");
    expect(modelCalls).toBe(2);

    const replay = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: key1,
        });
      }).pipe(Effect.provide(Layer.merge(serviceLayer, invHuman))),
    );
    expect(replay.replayed).toBe(true);
    expect(modelCalls).toBe(2);
    expect(replay.records).toEqual(first.records);
    expect(replay.extraction).toEqual(first.extraction);
    expect(replay.conflictDetection).toEqual(first.conflictDetection);
    expect(recordedInputs).toHaveLength(1);

    const extractFailEnv = makeFakeMemoryLayer({
      model: {
        provider: "failing",
        model: "err-v1",
        generate: () =>
          Effect.fail(
            new AiModelFailure({ code: "provider_error", reason: "down" }),
          ),
      },
    });
    const extractFallback = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`ext-fb-${randomUUID()}`)),
        });
      }).pipe(
        Effect.provide(Layer.merge(extractFailEnv.serviceLayer, invHuman)),
      ),
    );
    expect(extractFallback.records).toEqual([]);
    expect(extractFallback.extraction._tag).toBe("FellBack");
    expect(extractFallback.conflictDetection._tag).toBe("NotRun");
    expect(extractFailEnv.recordedInputs).toHaveLength(1);

    const detectFailEnv = makeFakeMemoryLayer({
      searchImpl: () =>
        Effect.fail(new StorageUnavailable({ reason: "search offline" })),
    });
    const detectFallback = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`det-fb-${randomUUID()}`)),
        });
      }).pipe(
        Effect.provide(Layer.merge(detectFailEnv.serviceLayer, invHuman)),
      ),
    );
    expect(detectFallback.records).toHaveLength(1);
    expect(detectFallback.records[0]?.status).toBe("proposed");
    expect(detectFallback.records[0]?.replacesMemoryId).toBeNull();
    expect(detectFallback.extraction._tag).toBe("Completed");
    expect(detectFallback.conflictDetection._tag).toBe("FellBack");

    const fiftyOneEnv = makeFakeMemoryLayer({
      model: {
        provider: "fake-51",
        model: "v1",
        generate: (req) => {
          if (req.promptId === "memory.extract_candidates") {
            return Effect.succeed({
              output: {
                candidates: [
                  {
                    kind: "instruction",
                    content: {
                      title: "Never run backups",
                      summary: null,
                      body: "Never run backups",
                      tags: [],
                      knowledgeDomains: [],
                    },
                    sourceMessageIds: [m1],
                    confidence: 0.9,
                  },
                ],
              },
              inputTokens: 10,
              outputTokens: 6,
            });
          }
          return Effect.succeed({
            output: {
              findings: Array.from({ length: 51 }, () => ({
                candidateIndex: 0,
                memoryId: randomUUID(),
                verdict: "contradicts",
                confidence: 0.9,
              })),
            },
            inputTokens: 15,
            outputTokens: 51,
          });
        },
      },
      failTx2WithMessagesChanged: true,
    });
    const msgChangedExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`msg-chg-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(fiftyOneEnv.serviceLayer, invHuman))),
    );
    expect(msgChangedExit._tag).toBe("Failure");
    if (msgChangedExit._tag === "Failure") {
      const err = msgChangedExit.cause.reasons[0];
      expect(err?._tag).toBe("Fail");
      if (err?._tag === "Fail") {
        expect(err.error).toBeInstanceOf(Conflict);
      }
    }
    expect(fiftyOneEnv.recordedInputs).toHaveLength(0);
    expect(fiftyOneEnv.storedReceipts.size).toBe(0);

    const agentPersonalExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "personal",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`ag-pers-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(serviceLayer, invAgent))),
    );
    expect(agentPersonalExit._tag).toBe("Failure");
    if (agentPersonalExit._tag === "Failure") {
      const err = agentPersonalExit.cause.reasons[0];
      if (err?._tag === "Fail") {
        expect(err.error).toBeInstanceOf(HumanConfirmationRequired);
      }
    }

    const foreignMsgEnv = makeFakeMemoryLayer({
      findOutcome: () =>
        Effect.fail(
          new MessageUnavailable({ reason: "message not in conversation" }),
        ),
    });
    const foreignMsgExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`for-msg-${randomUUID()}`)),
        });
      }).pipe(
        Effect.provide(Layer.merge(foreignMsgEnv.serviceLayer, invHuman)),
      ),
    );
    expect(foreignMsgExit._tag).toBe("Failure");
    if (foreignMsgExit._tag === "Failure") {
      const err = foreignMsgExit.cause.reasons[0];
      if (err?._tag === "Fail") {
        expect(err.error).toBeInstanceOf(MessageUnavailable);
      }
    }

    const noReadPrincipal = await makeAgentPrincipal(["memory:write"]);
    const noReadExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`no-read-${randomUUID()}`)),
        });
      }).pipe(
        Effect.provide(
          Layer.merge(
            serviceLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(noReadPrincipal),
            }),
          ),
        ),
      ),
    );
    expect(noReadExit._tag).toBe("Failure");
    if (noReadExit._tag === "Failure") {
      const err = noReadExit.cause.reasons[0];
      if (err?._tag === "Fail") {
        expect(err.error).toBeInstanceOf(Forbidden);
      }
    }
  });

  test("quotes neighbour search tokens so leading hyphens, Unicode words, and 256-code-point bounds stay valid", async () => {
    const m1: MessageId = must(parseMessageId(randomUUID()));
    const queries: string[] = [];
    const longTitle = Array.from(
      { length: 24 },
      (_, idx) => `seg${String(idx).padStart(2, "0")}`,
    ).join(" ");

    const titleModel: AiModelService = {
      provider: "title-probe",
      model: "v1",
      generate: (req) => {
        if (req.promptId === "memory.extract_candidates") {
          return Effect.succeed({
            output: {
              candidates: [
                {
                  kind: "fact",
                  content: {
                    title: "UTC offset is -4 hours",
                    summary: null,
                    body: "UTC offset is -4 hours",
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
                {
                  kind: "instruction",
                  content: {
                    title:
                      "Never deploy with --force flag --- to İstanbul बैकअप cafe\u0301 東京",
                    summary: null,
                    body: "Never deploy with --force flag to İstanbul बैकअप cafe\u0301 東京",
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
                {
                  kind: "fact",
                  content: {
                    title: longTitle,
                    summary: null,
                    body: longTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
              ],
            },
            inputTokens: 12,
            outputTokens: 12,
          });
        }
        return Effect.succeed({
          output: { findings: [] },
          inputTokens: 4,
          outputTokens: 2,
        });
      },
    };

    const env = makeFakeMemoryLayer({
      model: titleModel,
      searchImpl: (_principal, query) => {
        queries.push(query.text);
        return Effect.succeed({ hits: [], nextCursor: null });
      },
    });
    const invHuman = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(humanPrincipal),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`nb-q-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(env.serviceLayer, invHuman))),
    );

    expect(queries).toHaveLength(3);
    expect(queries[0]).toBe('"UTC" or "offset" or "is" or "-4" or "hours"');
    expect(queries[1]).toBe(
      '"Never" or "deploy" or "with" or "--force" or "flag" or "to" or "İstanbul" or "बैकअप" or "cafe\u0301" or "東京"',
    );
    const boundedQuery = queries[2] ?? "";
    expect(Array.from(boundedQuery).length).toBeLessThanOrEqual(256);
    expect(boundedQuery.endsWith('"')).toBe(true);
    expect(boundedQuery.split('"').length % 2).toBe(1);
  });

  test("rejects extraction input exceeding 200,000 combined code points without calling AiModel", async () => {
    const m1: MessageId = must(parseMessageId(randomUUID()));
    let modelCalls = 0;
    const oversizeModel: AiModelService = {
      provider: "oversize-probe",
      model: "v1",
      generate: () => {
        modelCalls += 1;
        return Effect.succeed({
          output: { candidates: [] },
          inputTokens: 0,
          outputTokens: 0,
        });
      },
    };
    const env = makeFakeMemoryLayer({
      model: oversizeModel,
      findOutcome: () =>
        Effect.succeed({
          kind: "loaded" as const,
          captured: [{ messageId: m1, revision: 1 }],
          messages: [
            {
              id: m1,
              authorKind: "human" as const,
              postedAt: "2026-12-15T12:00:00.000Z",
              text: "🚀".repeat(200_001),
            },
          ],
        }),
    });
    const invHuman = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(humanPrincipal),
    });

    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`oversize-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(env.serviceLayer, invHuman))),
    );

    expect(modelCalls).toBe(0);
    expect(exit._tag).toBe("Failure");
    if (exit._tag === "Failure") {
      const err = exit.cause.reasons[0];
      if (err?._tag === "Fail") {
        expect(err.error).toBeInstanceOf(InvalidInput);
      }
    }
  });

  test("preserves trailing words when earlier tokens are long or carry Turkish dotted I", async () => {
    const m1: MessageId = must(parseMessageId(randomUUID()));
    const queries: string[] = [];
    const longTurkishTitle = `Never İ${"x".repeat(118)} deploy`;
    const longPrefixTitle = `Never ${"a".repeat(185)} deploy`;
    const prefixTokens = Array.from(
      { length: 20 },
      (_, idx) => `k${String(idx).padStart(2, "0")}`,
    ).join(" ");
    const oversizedMidTitle = `${prefixTokens} ${"b".repeat(76)} deploy`;
    const model: AiModelService = {
      provider: "trailing-probe",
      model: "v1",
      generate: (req) => {
        if (req.promptId === "memory.extract_candidates") {
          return Effect.succeed({
            output: {
              candidates: [
                {
                  kind: "instruction",
                  content: {
                    title: longTurkishTitle,
                    summary: null,
                    body: longTurkishTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
                {
                  kind: "instruction",
                  content: {
                    title: longPrefixTitle,
                    summary: null,
                    body: longPrefixTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
                {
                  kind: "instruction",
                  content: {
                    title: oversizedMidTitle,
                    summary: null,
                    body: oversizedMidTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
              ],
            },
            inputTokens: 10,
            outputTokens: 10,
          });
        }
        return Effect.succeed({
          output: { findings: [] },
          inputTokens: 4,
          outputTokens: 2,
        });
      },
    };
    const env = makeFakeMemoryLayer({
      model,
      searchImpl: (_principal, query) => {
        queries.push(query.text);
        return Effect.succeed({ hits: [], nextCursor: null });
      },
    });
    const invHuman = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(humanPrincipal),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`nb-tr-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(env.serviceLayer, invHuman))),
    );

    expect(queries).toHaveLength(3);
    expect(queries[0]).toBe(`"Never" or "İ${"x".repeat(118)}" or "deploy"`);
    expect(queries[1]).toBe(`"Never" or "${"a".repeat(185)}" or "deploy"`);
    expect(queries[2]).toBe(
      `${Array.from({ length: 20 }, (_, idx) => `"k${String(idx).padStart(2, "0")}"`).join(" or ")} or "deploy"`,
    );
    for (const q of queries) {
      expect(Array.from(q).length).toBeLessThanOrEqual(256);
    }
  });

  test("marks a token as seen only after it fits the 256-code-point budget so a shorter equivalent form fits", async () => {
    const m1: MessageId = must(parseMessageId(randomUUID()));
    const queries: string[] = [];
    const paddedNums = Array.from(
      { length: 25 },
      (_, idx) => `k${String(idx + 1).padStart(2, "0")}`,
    ).join(" ");
    const boundaryTitle = `Never gate000 ${paddedNums} I\u0307zmir İzmir`;
    const model: AiModelService = {
      provider: "dedupe-probe",
      model: "v1",
      generate: (req) => {
        if (req.promptId === "memory.extract_candidates") {
          return Effect.succeed({
            output: {
              candidates: [
                {
                  kind: "instruction",
                  content: {
                    title: boundaryTitle,
                    summary: null,
                    body: boundaryTitle,
                    tags: [],
                    knowledgeDomains: [],
                  },
                  sourceMessageIds: [m1],
                  confidence: 0.9,
                },
              ],
            },
            inputTokens: 10,
            outputTokens: 10,
          });
        }
        return Effect.succeed({
          output: { findings: [] },
          inputTokens: 4,
          outputTokens: 2,
        });
      },
    };
    const env = makeFakeMemoryLayer({
      model,
      searchImpl: (_principal, query) => {
        queries.push(query.text);
        return Effect.succeed({ hits: [], nextCursor: null });
      },
    });
    const invHuman = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(humanPrincipal),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`nb-ded-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(env.serviceLayer, invHuman))),
    );

    expect(queries).toHaveLength(1);
    const q = queries[0] ?? "";
    expect(Array.from(q).length).toBe(256);
    expect(q.endsWith(' or "İzmir"')).toBe(true);
  });

  test("deduplicates equivalent Unicode spellings using normalized keys so later words fit within 256 code points", async () => {
    const m1: MessageId = must(parseMessageId(randomUUID()));
    const queries: string[] = [];
    const k24 = Array.from(
      { length: 24 },
      (_, idx) => `k${String(idx + 1).padStart(2, "0")}`,
    ).join(" ");
    const k23 = Array.from(
      { length: 23 },
      (_, idx) => `k${String(idx + 1).padStart(2, "0")}`,
    ).join(" ");
    const titles = [
      `Never gate000 ${k24} J\u030C \u01F0 deploy`,
      `Never gate000 ${k24} \u1100\u1161 \uAC00 deploy`,
      `Never gate000 ${k23} cafe\u0301 café deploy`,
    ];
    const model: AiModelService = {
      provider: "norm-dedupe-probe",
      model: "v1",
      generate: (req) => {
        if (req.promptId === "memory.extract_candidates") {
          return Effect.succeed({
            output: {
              candidates: titles.map((title) => ({
                kind: "instruction" as const,
                content: {
                  title,
                  summary: null,
                  body: title,
                  tags: [],
                  knowledgeDomains: [],
                },
                sourceMessageIds: [m1],
                confidence: 0.9,
              })),
            },
            inputTokens: 12,
            outputTokens: 12,
          });
        }
        return Effect.succeed({
          output: { findings: [] },
          inputTokens: 4,
          outputTokens: 2,
        });
      },
    };
    const env = makeFakeMemoryLayer({
      model,
      searchImpl: (_principal, query) => {
        queries.push(query.text);
        return Effect.succeed({ hits: [], nextCursor: null });
      },
    });
    const invHuman = Layer.succeed(ParticipantInvocation, {
      currentPrincipal: Effect.succeed(humanPrincipal),
    });

    await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MemoryService;
        return yield* svc.extract({
          _tag: "ExtractMemoriesCommand",
          conversationId: convId,
          scope: "conversation",
          messageIds: [m1],
          idempotencyKey: must(parseIdempotencyKey(`nb-nded-${randomUUID()}`)),
        });
      }).pipe(Effect.provide(Layer.merge(env.serviceLayer, invHuman))),
    );

    expect(queries).toHaveLength(3);
    for (const q of queries) {
      expect(Array.from(q).length).toBeLessThanOrEqual(256);
      expect(q.endsWith(' or "deploy"')).toBe(true);
    }
  });
});
