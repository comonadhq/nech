import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { parseMemoryConflictId, parseMemoryId } from "@nech/auth";
import { Effect, Exit, Schema } from "effect";
import {
  computeMemoryConflictListQueryHash,
  computeMemoryListQueryHash,
  computeMemorySearchQueryHash,
  decodeMemoryConflictCursor,
  decodeMemoryListCursor,
  decodeMemorySearchCursor,
  encodeMemoryConflictCursor,
  encodeMemoryListCursor,
  encodeMemorySearchCursor,
  isMemoryGovernedKind,
  isMemoryTerminal,
  MEMORY_ACTION_VALUES,
  MEMORY_CREATE_STATUS_VALUES,
  MEMORY_KIND_VALUES,
  MEMORY_ORIGIN_VALUES,
  MEMORY_SCOPE_VALUES,
  MEMORY_STATUS_VALUES,
  memoryCreateStatus,
  MemorySearchInputSchema,
  nextMemoryState,
  normalizeMemorySearchKey,
  parseConfirmMemoryCommand,
  parseCreateMemoryCommand,
  parseDisputeMemoryCommand,
  parseExtractMemoriesCommand,
  parseListMemoriesQuery,
  parseResolveMemoryCommand,
  parseSearchMemoriesQuery,
  parseUpdateMemoryCommand,
  resolveMemoryAuthority,
  validateMemoryIdempotencyKey,
  validateMemorySourceUrl,
  type MemoryAuthority,
  type MemoryStatus,
} from "../src";

const AUTHORITIES: readonly MemoryAuthority[] = [
  "governance",
  "human",
  "machine",
];

describe("B15 Memory domain state machine, governance, cursors, and parsers", () => {
  test("[control:b15-state-domain] verifies all 525 transition cases and all 180 create cases match governance rules", () => {
    let transitionCount = 0;
    for (const fromStatus of MEMORY_STATUS_VALUES) {
      for (const action of MEMORY_ACTION_VALUES) {
        for (const kind of MEMORY_KIND_VALUES) {
          for (const authority of AUTHORITIES) {
            transitionCount += 1;
            const verdict = nextMemoryState({
              fromStatus,
              action,
              kind,
              authority,
            });
            const governed = isMemoryGovernedKind(kind);

            if (isMemoryTerminal(fromStatus)) {
              expect(verdict).toEqual({
                allowed: false,
                errorCode: "invalid_transition",
              });
              continue;
            }

            if (fromStatus === "proposed") {
              if (action === "update") {
                expect(verdict).toEqual({
                  allowed: true,
                  toStatus: "proposed",
                });
              } else if (action === "confirm" || action === "reject") {
                if (authority === "machine") {
                  expect(verdict).toEqual({
                    allowed: false,
                    errorCode: "human_confirmation_required",
                  });
                } else if (governed && authority !== "governance") {
                  expect(verdict).toEqual({
                    allowed: false,
                    errorCode: "forbidden_authority",
                  });
                } else {
                  expect(verdict).toEqual({
                    allowed: true,
                    toStatus: action === "confirm" ? "active" : "archived",
                  });
                }
              } else {
                expect(verdict).toEqual({
                  allowed: false,
                  errorCode: "invalid_transition",
                });
              }
              continue;
            }

            const expectedActiveTarget = new Map<string, MemoryStatus>([
              ["active:update", "active"],
              ["active:dispute", "disputed"],
              ["active:supersede", "superseded"],
              ["active:archive", "archived"],
              ["disputed:resolve", "active"],
              ["disputed:supersede", "superseded"],
              ["disputed:archive", "archived"],
            ]).get(`${fromStatus}:${action}`);

            if (expectedActiveTarget === undefined) {
              expect(verdict).toEqual({
                allowed: false,
                errorCode: "invalid_transition",
              });
            } else if (governed && authority === "machine") {
              expect(verdict).toEqual({
                allowed: false,
                errorCode: "human_confirmation_required",
              });
            } else if (governed && authority !== "governance") {
              expect(verdict).toEqual({
                allowed: false,
                errorCode: "forbidden_authority",
              });
            } else {
              expect(verdict).toEqual({
                allowed: true,
                toStatus: expectedActiveTarget,
              });
            }
          }
        }
      }
    }
    expect(transitionCount).toBe(525);

    let createCount = 0;
    for (const kind of MEMORY_KIND_VALUES) {
      for (const scope of MEMORY_SCOPE_VALUES) {
        for (const authority of AUTHORITIES) {
          for (const requestedStatus of MEMORY_CREATE_STATUS_VALUES) {
            for (const origin of MEMORY_ORIGIN_VALUES) {
              createCount += 1;
              const verdict = memoryCreateStatus({
                kind,
                scope,
                authority,
                requestedStatus,
                origin,
              });
              if (origin === "ai_extracted") {
                if (scope === "personal" && authority === "machine") {
                  expect(verdict).toEqual({
                    allowed: false,
                    errorCode: "human_confirmation_required",
                  });
                } else {
                  expect(verdict).toEqual({
                    allowed: true,
                    status: "proposed",
                  });
                }
              } else if (scope === "personal" && authority === "machine") {
                if (
                  isMemoryGovernedKind(kind) ||
                  requestedStatus === "proposed"
                ) {
                  expect(verdict).toEqual({
                    allowed: false,
                    errorCode: "human_confirmation_required",
                  });
                } else {
                  expect(verdict).toEqual({ allowed: true, status: "active" });
                }
              } else if (
                isMemoryGovernedKind(kind) &&
                authority !== "governance"
              ) {
                expect(verdict).toEqual({ allowed: true, status: "proposed" });
              } else {
                expect(verdict).toEqual({
                  allowed: true,
                  status: requestedStatus,
                });
              }
            }
          }
        }
      }
    }
    expect(createCount).toBe(180);
    expect(transitionCount + createCount).toBe(705);
  });

  test("resolves governance authority per principal kind and scope", () => {
    expect(
      resolveMemoryAuthority({
        principalKind: "machine",
        scope: "workspace",
        isOwner: true,
        isActiveConversationMember: true,
        isWorkspaceAdmin: true,
      }),
    ).toBe("machine");
    expect(
      resolveMemoryAuthority({
        principalKind: "human",
        scope: "personal",
        isOwner: true,
        isActiveConversationMember: false,
        isWorkspaceAdmin: false,
      }),
    ).toBe("governance");
    expect(
      resolveMemoryAuthority({
        principalKind: "human",
        scope: "personal",
        isOwner: false,
        isActiveConversationMember: true,
        isWorkspaceAdmin: true,
      }),
    ).toBe("human");
    expect(
      resolveMemoryAuthority({
        principalKind: "human",
        scope: "conversation",
        isOwner: false,
        isActiveConversationMember: true,
        isWorkspaceAdmin: false,
      }),
    ).toBe("governance");
    expect(
      resolveMemoryAuthority({
        principalKind: "human",
        scope: "conversation",
        isOwner: false,
        isActiveConversationMember: false,
        isWorkspaceAdmin: true,
      }),
    ).toBe("human");
    expect(
      resolveMemoryAuthority({
        principalKind: "human",
        scope: "workspace",
        isOwner: false,
        isActiveConversationMember: true,
        isWorkspaceAdmin: true,
      }),
    ).toBe("governance");
    expect(
      resolveMemoryAuthority({
        principalKind: "human",
        scope: "workspace",
        isOwner: false,
        isActiveConversationMember: true,
        isWorkspaceAdmin: false,
      }),
    ).toBe("human");
  });

  test("enforces exact float4 text rank, 6-digit microsecond timestamp, and query hash on memory cursors", () => {
    const id = parseMemoryId(randomUUID());
    const conflictId = parseMemoryConflictId(randomUUID());
    expect(id.ok && conflictId.ok).toBe(true);
    if (!id.ok || !conflictId.ok) return;

    const searchHash = computeMemorySearchQueryHash({
      text: "postgres ledger",
      filters: {
        scope: "workspace",
        conversationId: null,
        kinds: ["decision"],
        statuses: ["active"],
        tags: ["infra"],
        knowledgeDomains: null,
      },
    });
    const encoded = encodeMemorySearchCursor({
      rankText: "0.0607927",
      updatedAtText: "2026-12-15T12:34:56.000001Z",
      id: id.value,
      queryHash: searchHash,
    });
    expect(decodeMemorySearchCursor(encoded, searchHash)).toEqual({
      ok: true,
      value: {
        rankText: "0.0607927",
        updatedAtText: "2026-12-15T12:34:56.000001Z",
        id: id.value,
        queryHash: searchHash,
      },
    });
    expect(
      decodeMemorySearchCursor(
        encodeMemorySearchCursor({
          rankText: "0",
          updatedAtText: "2026-12-15T12:34:56.000000Z",
          id: id.value,
          queryHash: searchHash,
        }),
        searchHash,
      ).ok,
    ).toBe(true);
    expect(decodeMemorySearchCursor(encoded, "0".repeat(64))).toEqual({
      ok: false,
      error: "cursor does not match query",
    });

    const badRanks = [
      "NaN",
      "Infinity",
      "-1",
      "-0.1",
      "1e+39",
      "1e-50",
      "0.0",
      "01",
      "",
    ];
    for (const badRank of badRanks) {
      const raw = Buffer.from(
        JSON.stringify({
          v: 1,
          r: badRank,
          u: "2026-12-15T12:34:56.000001Z",
          i: id.value,
          h: searchHash,
        }),
        "utf8",
      ).toString("base64url");
      expect(decodeMemorySearchCursor(raw, searchHash).ok).toBe(false);
    }

    const badTimestamps = [
      "2026-12-15T12:34:56.0000001Z",
      "2026-12-15T12:34:56.000Z",
      "2026-02-30T12:34:56.000000Z",
      "2026-12-15T25:00:00.000000Z",
    ];
    for (const badTs of badTimestamps) {
      const raw = Buffer.from(
        JSON.stringify({
          v: 1,
          r: "0.5",
          u: badTs,
          i: id.value,
          h: searchHash,
        }),
        "utf8",
      ).toString("base64url");
      expect(decodeMemorySearchCursor(raw, searchHash).ok).toBe(false);
    }

    const extraKeyRaw = Buffer.from(
      JSON.stringify({
        v: 1,
        r: "0.5",
        u: "2026-12-15T12:34:56.000001Z",
        i: id.value,
        h: searchHash,
        extra: 1,
      }),
      "utf8",
    ).toString("base64url");
    expect(decodeMemorySearchCursor(extraKeyRaw, searchHash).ok).toBe(false);

    const listHash = computeMemoryListQueryHash({
      scope: null,
      conversationId: null,
      kinds: null,
      statuses: ["active"],
      tags: null,
      knowledgeDomains: null,
    });
    const listCursor = encodeMemoryListCursor({
      updatedAtText: "2026-12-15T12:34:56.123456Z",
      id: id.value,
      queryHash: listHash,
    });
    expect(decodeMemoryListCursor(listCursor, listHash).ok).toBe(true);
    expect(decodeMemoryListCursor(listCursor, "1".repeat(64)).ok).toBe(false);

    const conflictHash = computeMemoryConflictListQueryHash({
      memoryId: id.value,
      status: "open",
      scope: null,
      conversationId: null,
    });
    const conflictCursor = encodeMemoryConflictCursor({
      createdAtText: "2026-12-15T12:34:56.654321Z",
      id: conflictId.value,
      queryHash: conflictHash,
    });
    expect(decodeMemoryConflictCursor(conflictCursor, conflictHash).ok).toBe(
      true,
    );
    expect(decodeMemoryConflictCursor(conflictCursor, "2".repeat(64)).ok).toBe(
      false,
    );
  });

  test("validates idempotency key prefix, source URLs, filter schemas, and door commands", () => {
    expect(validateMemoryIdempotencyKey("extract:abc:1").ok).toBe(false);
    expect(validateMemoryIdempotencyKey("normal-key-1").ok).toBe(true);

    expect(validateMemorySourceUrl("https://example.com/adr/0015").ok).toBe(
      true,
    );
    expect(validateMemorySourceUrl("http://example.com/insecure").ok).toBe(
      false,
    );
    expect(validateMemorySourceUrl("https://user@example.com/path").ok).toBe(
      false,
    );
    expect(validateMemorySourceUrl("https://example.com/has space").ok).toBe(
      false,
    );

    const decodeSearch = Schema.decodeUnknownSync(MemorySearchInputSchema);
    expect(() => decodeSearch({ text: "ledger", statuses: [] })).toThrow();
    expect(() => decodeSearch({ text: "ledger", kinds: [] })).toThrow();
    expect(() => decodeSearch({ text: "ledger", tags: [] })).toThrow();
    expect(() =>
      decodeSearch({ text: "ledger", knowledgeDomains: [] }),
    ).toThrow();

    const dupFilter = Effect.runSyncExit(
      parseSearchMemoriesQuery({
        text: "ledger",
        statuses: ["active", "active"],
      }),
    );
    expect(Exit.isFailure(dupFilter)).toBe(true);

    const listDefaults = Effect.runSync(parseListMemoriesQuery({}));
    expect(listDefaults.filters.statuses).toEqual(["active", "disputed"]);

    const badScope = Effect.runSyncExit(
      parseCreateMemoryCommand({
        scope: "conversation",
        kind: "fact",
        title: "Missing conversationId",
        idempotencyKey: "k-1",
      }),
    );
    expect(Exit.isFailure(badScope)).toBe(true);

    const badKeyCreate = Effect.runSyncExit(
      parseCreateMemoryCommand({
        scope: "workspace",
        kind: "fact",
        title: "Reserved prefix",
        idempotencyKey: "extract:reserved",
      }),
    );
    expect(Exit.isFailure(badKeyCreate)).toBe(true);

    const memId = randomUUID();
    const keptWithContent = Effect.runSyncExit(
      parseResolveMemoryCommand({
        memoryId: memId,
        expectedVersion: 2,
        resolution: "kept",
        title: "Forbidden content",
        idempotencyKey: "k-res-1",
      }),
    );
    expect(Exit.isFailure(keptWithContent)).toBe(true);

    const updatedWithoutTitle = Effect.runSyncExit(
      parseResolveMemoryCommand({
        memoryId: memId,
        expectedVersion: 2,
        resolution: "updated",
        idempotencyKey: "k-res-2",
      }),
    );
    expect(Exit.isFailure(updatedWithoutTitle)).toBe(true);

    const okUpdate = Effect.runSync(
      parseUpdateMemoryCommand({
        memoryId: memId,
        expectedVersion: 1,
        title: "  Trimmed title  ",
        tags: ["Beta", "alpha", "beta"],
        idempotencyKey: "k-upd-1",
      }),
    );
    expect(okUpdate.content.title).toBe("Trimmed title");
    expect(okUpdate.content.tags).toEqual(["alpha", "beta"]);

    const okConfirm = Effect.runSync(
      parseConfirmMemoryCommand({
        memoryId: memId,
        expectedVersion: 1,
        expectedReplacedVersion: 3,
        idempotencyKey: "k-conf-1",
      }),
    );
    expect(okConfirm.expectedReplacedVersion).toBe(3);

    const okDispute = Effect.runSync(
      parseDisputeMemoryCommand({
        memoryId: memId,
        expectedVersion: 2,
        reason: "Outdated value",
        idempotencyKey: "k-disp-1",
      }),
    );
    expect(okDispute.reason).toBe("Outdated value");

    const dupExtract = Effect.runSyncExit(
      parseExtractMemoriesCommand({
        conversationId: randomUUID(),
        scope: "conversation",
        messageIds: [memId, memId],
        idempotencyKey: "k-ext-1",
      }),
    );
    expect(Exit.isFailure(dupExtract)).toBe(true);
  });

  test("normalizeMemorySearchKey is idempotent across consecutive combining dots above and Unicode case folds", () => {
    const samples = [
      "İ\u0307zmir",
      "I\u0307\u0307zmir",
      "i\u0307\u0307\u0307zmir",
      "İ\u0323\u0307",
      "I\u0307\u0301",
      "J\u030C",
      "\u01F0",
      "ΚΌΣΜΟΣ-φως",
      "x\uA7CBy",
    ];
    for (const s of samples) {
      const once = normalizeMemorySearchKey(s);
      const twice = normalizeMemorySearchKey(once);
      expect(twice).toBe(once);
    }
    expect(normalizeMemorySearchKey("İ\u0307zmir")).toBe("izmir");
    expect(normalizeMemorySearchKey("I\u0307\u0307zmir")).toBe("izmir");
    expect(normalizeMemorySearchKey("i\u0307\u0307\u0307zmir")).toBe("izmir");
  });
});
