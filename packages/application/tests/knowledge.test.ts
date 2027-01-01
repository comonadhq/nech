import { ContactBudget, RateLimited } from "../src";
import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authorizeWorkerKnowledgeExpiry,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseKnowledgeRequestId,
  parseParticipantId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type KnowledgeExpiryLookupStore,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  InvalidInput,
  StorageUnavailable,
  type DueKnowledgeRequestRow,
  type ParticipantProfileSnapshot,
} from "@nech/domain";
import { Cause, Effect, Exit, Layer } from "effect";
import {
  KnowledgeService,
  KnowledgeServiceLive,
  KnowledgeSweepEnvironment,
  KnowledgeSweepUnitOfWork,
  KnowledgeUnitOfWork,
  ParticipantInvocation,
  ParticipantProfileService,
  ParticipantProfileServiceLive,
  ParticipantProfileUnitOfWork,
  sweepExpiredKnowledgeRequests,
  type ExpireKnowledgeRequestOutcome,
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
  scopes: readonly string[],
): Promise<ParticipantPrincipal> {
  const workspaceId = randomUUID();
  const participantId = randomUUID();
  const connectionId = randomUUID();
  const credentialId = randomUUID();
  const rawToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;
  const expectedHash = hashBearerToken(rawToken);
  const store: CredentialLookupStore = {
    async consumeContactBudget() {
      return { ok: true, value: { _tag: "Allowed" } };
    },
    async lookupCredentialByHash(tokenHash) {
      if (tokenHash !== expectedHash) return { ok: true, value: undefined };
      return {
        ok: true,
        value: {
          credentialId,
          workspaceId,
          participantId,
          connectionId,
          contactId: null,
          principalKind: "machine",
          contactStatus: null,
          scopes: [...scopes],
          revokedAt: null,
          expiresAt: null,
        },
      };
    },
    async lookupHumanParticipant() {
      return { ok: true, value: undefined };
    },
    async lookupOAuthAccessCredentialByHash() {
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
  };
  const auth = await authenticateBearerToken(
    store,
    rawToken,
    must(parseWorkspaceId(workspaceId)),
    () => new Date("2026-12-13T10:00:00.000Z"),
  );
  if (!auth.ok) throw new Error(auth.error._tag);
  return auth.value;
}

async function makeContactPrincipal(
  scopes: readonly string[],
): Promise<ParticipantPrincipal> {
  const workspaceId = randomUUID();
  const participantId = randomUUID();
  const contactId = randomUUID();
  const credentialId = randomUUID();
  const rawToken = `nech_pat_${randomUUID().replaceAll("-", "")}`;
  const expectedHash = hashBearerToken(rawToken);
  const store: CredentialLookupStore = {
    async consumeContactBudget() {
      return { ok: true, value: { _tag: "Allowed" } };
    },
    async lookupCredentialByHash(tokenHash) {
      if (tokenHash !== expectedHash) return { ok: true, value: undefined };
      return {
        ok: true,
        value: {
          credentialId,
          workspaceId,
          participantId,
          connectionId: null,
          contactId,
          principalKind: "external-contact",
          contactStatus: "active",
          scopes: [...scopes],
          revokedAt: null,
          expiresAt: null,
        },
      };
    },
    async lookupHumanParticipant() {
      return { ok: true, value: undefined };
    },
    async lookupOAuthAccessCredentialByHash() {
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
  };
  const auth = await authenticateBearerToken(
    store,
    rawToken,
    must(parseWorkspaceId(workspaceId)),
    () => new Date("2026-12-13T10:00:00.000Z"),
  );
  if (!auth.ok) throw new Error(auth.error._tag);
  return auth.value;
}

describe("B14 application ParticipantProfileService, KnowledgeService, and sweepExpiredKnowledgeRequests", () => {
  test("[control:b14-app-guards] enforces scopes, blocks contact discovery and charges scoped contact posts, forbids machine self-handle edits, and unwraps post-commit Rejected outcomes", async () => {
    let profileTxCalls = 0;
    const profileUow = Layer.succeed(ParticipantProfileUnitOfWork, {
      transaction: () => {
        profileTxCalls += 1;
        return Effect.fail(new StorageUnavailable({ reason: "unexpected tx" }));
      },
    });
    const profileLayer = ParticipantProfileServiceLive.pipe(
      Layer.provide(profileUow),
    );

    const contact = await makeContactPrincipal([
      "knowledge:read",
      "knowledge:write",
    ]);
    const contactFindExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* ParticipantProfileService;
        return yield* svc.findAgents({
          _tag: "FindAgentsQuery",
          capabilities: [],
          query: null,
          kinds: ["agent", "service"],
          cursor: undefined,
          limit: 20,
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            profileLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(contact),
            }),
          ),
        ),
      ),
    );
    expect(profileTxCalls).toBe(0);
    expect(Exit.isFailure(contactFindExit)).toBe(true);
    if (Exit.isFailure(contactFindExit)) {
      const fail = Cause.findFail(contactFindExit.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "Forbidden",
      );
    }

    const machine = await makeMachinePrincipal([
      "knowledge:read",
      "knowledge:write",
    ]);
    const machineHandleExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* ParticipantProfileService;
        return yield* svc.updateProfile({
          _tag: "UpdateParticipantProfileCommand",
          setHandle: true,
          handle: "impersonated-human",
          setDescription: false,
          description: null,
          setCapabilities: false,
          capabilities: null,
          setKnowledgeDomains: false,
          knowledgeDomains: null,
          expectedRevision: null,
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            profileLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(machine),
            }),
          ),
        ),
      ),
    );
    expect(profileTxCalls).toBe(0);
    expect(Exit.isFailure(machineHandleExit)).toBe(true);
    if (Exit.isFailure(machineHandleExit)) {
      const fail = Cause.findFail(machineHandleExit.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "Forbidden",
      );
    }

    const noReadMachine = await makeMachinePrincipal(["messages:read"]);
    const noScopeExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* ParticipantProfileService;
        return yield* svc.get({
          _tag: "GetParticipantQuery",
          participantId: must(parseParticipantId(randomUUID())),
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            profileLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(noReadMachine),
            }),
          ),
        ),
      ),
    );
    expect(profileTxCalls).toBe(0);
    expect(Exit.isFailure(noScopeExit)).toBe(true);
    if (Exit.isFailure(noScopeExit)) {
      const fail = Cause.findFail(noScopeExit.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "Forbidden",
      );
    }

    const sampleProfile: ParticipantProfileSnapshot = {
      participantId: machine.participantId,
      handle: "agent-a",
      displayName: "Agent A",
      kind: "agent",
      role: "member",
      ownerParticipantId: null,
      description: "Ops agent",
      capabilities: ["sql"],
      knowledgeDomains: ["ops"],
      profileRevision: 1,
      active: true,
    };
    const okProfileLayer = ParticipantProfileServiceLive.pipe(
      Layer.provide(
        Layer.succeed(ParticipantProfileUnitOfWork, {
          transaction: (_principal, fn) =>
            fn({
              getSelfProfile: () => Effect.succeed(sampleProfile),
              getParticipant: () => Effect.succeed(sampleProfile),
              findAgents: () =>
                Effect.succeed({
                  agents: [sampleProfile],
                  hasMore: false,
                  nextCursor: null,
                }),
              findKnowledgeSources: () =>
                Effect.succeed({
                  sources: [],
                  hasMore: false,
                  nextCursor: null,
                }),
              updateParticipantProfile: () => Effect.succeed(sampleProfile),
              describeAgent: () => Effect.succeed(sampleProfile),
              renameAgent: () => Effect.succeed(sampleProfile),
              adminUpdateParticipantProfile: () =>
                Effect.succeed(sampleProfile),
            }),
        }),
      ),
    );
    const updated = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* ParticipantProfileService;
        return yield* svc.updateProfile({
          _tag: "UpdateParticipantProfileCommand",
          setHandle: false,
          handle: null,
          setDescription: true,
          description: "Ops agent",
          setCapabilities: true,
          capabilities: ["sql"],
          setKnowledgeDomains: true,
          knowledgeDomains: ["ops"],
          expectedRevision: 0,
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            okProfileLayer,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(machine),
            }),
          ),
        ),
      ),
    );
    expect(updated.handle).toBe("agent-a");

    let knowledgeTxCommitted = 0;
    const knowledgeLayer = KnowledgeServiceLive.pipe(
      Layer.provide(
        Layer.succeed(KnowledgeUnitOfWork, {
          transaction: (_principal, fn) =>
            fn({
              askKnowledge: () =>
                Effect.fail(new InvalidInput({ reason: "unused", issues: [] })),
              listKnowledgeRequests: () =>
                Effect.succeed({
                  requests: [],
                  hasMore: false,
                  nextCursor: null,
                }),
              getKnowledgeRequest: () =>
                Effect.fail(new InvalidInput({ reason: "unused", issues: [] })),
              answerKnowledge: (cmd) => {
                knowledgeTxCommitted += 1;
                return Effect.succeed({
                  _tag: "Expired" as const,
                  knowledgeRequestId: cmd.knowledgeRequestId,
                  reason: "knowledge request expired",
                });
              },
              listHeldFiles: () => Effect.succeed({ files: [] }),
              listPendingAnswers: () =>
                Effect.succeed({ items: [], hasMore: false }),
              decidePendingAnswer: () =>
                Effect.fail(new InvalidInput({ reason: "unused", issues: [] })),
              listAnswerPermissions: () => Effect.succeed({ items: [] }),
              endAnswerPermission: () =>
                Effect.fail(new InvalidInput({ reason: "unused", issues: [] })),
              cancelKnowledgeRequest: (cmd) => {
                knowledgeTxCommitted += 1;
                return Effect.succeed({
                  _tag: "Expired" as const,
                  knowledgeRequestId: cmd.knowledgeRequestId,
                  reason: "knowledge request expired",
                });
              },
            }),
        }),
      ),
    );

    const charges: unknown[] = [];
    const budget = Layer.succeed(ContactBudget, {
      now: () => new Date(0),
      consume: (principal, bucket, now) => {
        charges.push([principal.participantId, bucket, now]);
        return Effect.fail(new RateLimited({ retryAfterMs: 2000 }));
      },
    });
    const contactAskExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* KnowledgeService;
        return yield* svc.ask({
          _tag: "AskKnowledgeCommand",
          conversationId: must(parseConversationId(randomUUID())),
          recipientParticipantId: must(parseParticipantId(randomUUID())),
          question: "Can external contacts ask?",
          purpose: "Test guard",
          domains: [],
          sourcesRequested: false,
          followUpAllowed: true,
          persistencePreference: "none",
          expiresInSeconds: 300,
          hasUsualTime: true,
          idempotencyKey: must(parseIdempotencyKey("k-contact-ask")),
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            knowledgeLayer,
            budget,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(contact),
            }),
          ),
        ),
      ),
    );
    expect(knowledgeTxCommitted).toBe(0);
    expect(charges).toEqual([[contact.participantId, "message", new Date(0)]]);
    if (!Exit.isFailure(contactAskExit))
      throw new Error("budget denial ignored");
    expect(Cause.findFail(contactAskExit.cause)).toMatchObject({
      success: { error: { _tag: "RateLimited", retryAfterMs: 2000 } },
    });
    const answerRejectedExit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const svc = yield* KnowledgeService;
        return yield* svc.answer({
          _tag: "AnswerKnowledgeCommand",
          knowledgeRequestId: must(parseKnowledgeRequestId(randomUUID())),
          outcome: "unknown",
          answer: null,
          note: null,
          sources: [],
          uncertainties: [],
          asOfAt: null,
          idempotencyKey: must(parseIdempotencyKey("k-ans-exp")),
        });
      }).pipe(
        Effect.provide(
          Layer.mergeAll(
            knowledgeLayer,
            budget,
            Layer.succeed(ParticipantInvocation, {
              currentPrincipal: Effect.succeed(machine),
            }),
          ),
        ),
      ),
    );
    expect(knowledgeTxCommitted).toBe(1);
    expect(Exit.isFailure(answerRejectedExit)).toBe(true);
    if (Exit.isFailure(answerRejectedExit)) {
      const fail = Cause.findFail(answerRejectedExit.cause);
      expect(fail._tag === "Success" && fail.success.error._tag).toBe(
        "KnowledgeRequestExpired",
      );
    }
  });

  test("[control:b14-knowledge-sweep-unit] paginates keyset due knowledge requests, counts outcomes, tolerates per-item errors, and stops on deadline", async () => {
    const wsId = must(parseWorkspaceId(randomUUID()));
    const rows: readonly DueKnowledgeRequestRow[] = [0, 1, 2, 3].map((i) => ({
      workspaceId: wsId,
      knowledgeRequestId: must(parseKnowledgeRequestId(randomUUID())),
      expiresAt: new Date(1_700_000_000_000 + i * 1_000),
      expiresAtCursor: `2026-12-13T00:00:0${String(i)}.000000+00:00`,
    }));

    const lookup: KnowledgeExpiryLookupStore = {
      async lookupKnowledgeRequestForWorker(targetWs, targetId) {
        const hit = rows.find(
          (r) =>
            r.workspaceId === targetWs && r.knowledgeRequestId === targetId,
        );
        if (hit === undefined) return { ok: true, value: undefined };
        return {
          ok: true,
          value: {
            workspaceId: hit.workspaceId,
            knowledgeRequestId: hit.knowledgeRequestId,
          },
        };
      },
    };

    const pageCalls: {
      readonly afterExpiresAt?: string | undefined;
      readonly afterId?: string | undefined;
      readonly limit: number;
    }[] = [];
    const targetErrors: string[] = [];

    const layer = Layer.mergeAll(
      Layer.succeed(KnowledgeSweepUnitOfWork, {
        listDueKnowledgeRequests: (input) => {
          pageCalls.push(input);
          const startIdx =
            input.afterId === undefined
              ? 0
              : rows.findIndex((r) => r.knowledgeRequestId === input.afterId) +
                1;
          return Effect.succeed(rows.slice(startIdx, startIdx + input.limit));
        },
        authorizeWorkerKnowledgeExpiry: (workspaceId, knowledgeRequestId) =>
          Effect.promise(async () => {
            const auth = await authorizeWorkerKnowledgeExpiry(
              lookup,
              workspaceId,
              knowledgeRequestId,
            );
            if (!auth.ok) throw new Error(auth.error._tag);
            return auth.value;
          }),
        expireKnowledgeRequest: (_principal, knowledgeRequestId) => {
          const idx = rows.findIndex(
            (r) => r.knowledgeRequestId === knowledgeRequestId,
          );
          if (idx === 0) {
            return Effect.succeed<ExpireKnowledgeRequestOutcome>({
              kind: "expired",
            });
          }
          if (idx === 1) {
            return Effect.succeed<ExpireKnowledgeRequestOutcome>({
              kind: "busy",
            });
          }
          if (idx === 2) {
            return Effect.succeed<ExpireKnowledgeRequestOutcome>({
              kind: "already_terminal",
            });
          }
          return Effect.fail(
            new StorageUnavailable({ reason: "transient failure" }),
          );
        },
        endDueMessages: (limit) => Effect.succeed(limit + 1),
      }),
      Layer.succeed(KnowledgeSweepEnvironment, {
        nowMs: () => 1_700_000_050_000,
        defaultPageSize: 2,
        defaultBudgetMs: 45_000,
      }),
    );

    const drained = await Effect.runPromise(
      sweepExpiredKnowledgeRequests({
        onTargetError: (target, err) => {
          targetErrors.push(`${target.knowledgeRequestId}:${err._tag}`);
        },
      }).pipe(Effect.provide(layer)),
    );
    expect(drained).toEqual({
      scanned: 4,
      expired: 1,
      busy: 1,
      notDue: 0,
      alreadyTerminal: 1,
      messagesEnded: 3,
      stoppedBy: "drained",
    });
    expect(pageCalls).toEqual([
      { limit: 2 },
      {
        afterExpiresAt: rows[1]?.expiresAtCursor,
        afterId: rows[1]?.knowledgeRequestId,
        limit: 2,
      },
      {
        afterExpiresAt: rows[3]?.expiresAtCursor,
        afterId: rows[3]?.knowledgeRequestId,
        limit: 2,
      },
    ]);
    expect(targetErrors).toHaveLength(1);

    let tick = 0;
    const deadlineLayer = Layer.mergeAll(
      Layer.succeed(KnowledgeSweepUnitOfWork, {
        listDueKnowledgeRequests: () => Effect.succeed(rows),
        authorizeWorkerKnowledgeExpiry: (workspaceId, knowledgeRequestId) =>
          Effect.promise(async () => {
            const auth = await authorizeWorkerKnowledgeExpiry(
              lookup,
              workspaceId,
              knowledgeRequestId,
            );
            if (!auth.ok) throw new Error(auth.error._tag);
            return auth.value;
          }),
        expireKnowledgeRequest: () =>
          Effect.succeed<ExpireKnowledgeRequestOutcome>({ kind: "expired" }),
        endDueMessages: () => Effect.succeed(0),
      }),
      Layer.succeed(KnowledgeSweepEnvironment, {
        nowMs: () => {
          tick += 30_000;
          return tick;
        },
        defaultPageSize: 2,
        defaultBudgetMs: 45_000,
      }),
    );

    const stopped = await Effect.runPromise(
      sweepExpiredKnowledgeRequests().pipe(Effect.provide(deadlineLayer)),
    );
    expect(stopped.stoppedBy).toBe("deadline");
    expect(stopped.scanned).toBeLessThan(rows.length);
  });
});
