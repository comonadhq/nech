import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { Effect, Exit, Schema } from "effect";
import { parseParticipantId, parseRequestId } from "@nech/auth";
import {
  ConversationMessageSchema,
  decodeRequestListCursor,
  EditMessageInputSchema,
  encodeRequestListCursor,
  isRequestExpirable,
  isRequestOverdue,
  isRequestTerminal,
  MAX_REQUEST_BODY_CODE_POINTS,
  MAX_REQUEST_INPUT_BYTES,
  MAX_REQUEST_NOTE_CODE_POINTS,
  MAX_REQUEST_RESPONSE_DATA_BYTES,
  MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS,
  MAX_REQUEST_TITLE_CODE_POINTS,
  MAX_REQUEST_TTL_SECONDS,
  MAX_REQUEST_CLAIM_LEASE_SECONDS,
  MIN_REQUEST_CLAIM_LEASE_SECONDS,
  MIN_REQUEST_TTL_SECONDS,
  nextRequestState,
  parseAdminCancelRequestCommand,
  parseClaimRequestCommand,
  parseCreateRequestCommand,
  validateCreateRequestParticipants,
  parseListRequestsQuery,
  parseReleaseRequestCommand,
  parseRenewRequestLeaseCommand,
  parseRespondToRequestCommand,
  parseReturnRequestCommand,
  REQUEST_ACTION_VALUES,
  REQUEST_ACTOR_ROLE_VALUES,
  REQUEST_STATUS_VALUES,
  SearchMessageHitSchema,
  SendMessageInputSchema,
  type RequestAwaiting,
} from "../src";

describe("B11 pure Request domain and correlated message contracts", () => {
  test("[control:b11-state-matrix] enforces exact 18 directed pairs / 21 directed edges and 23 combined pairs / 26 combined edges across 7,560 combinations", () => {
    const directedPairs = new Set<string>();
    const directedEdges = new Set<string>();
    const combinedPairs = new Set<string>();
    const combinedEdges = new Set<string>();
    const awaitingOptions: readonly (RequestAwaiting | null)[] = [
      null,
      "requester",
      "assignee",
    ];
    let totalCombinations = 0;

    for (const fromStatus of REQUEST_STATUS_VALUES) {
      for (const action of REQUEST_ACTION_VALUES) {
        for (const actorRole of REQUEST_ACTOR_ROLE_VALUES) {
          for (const requiresReview of [false, true]) {
            for (const awaiting of awaitingOptions) {
              for (const claimable of [false, true]) {
                totalCombinations += 1;
                const verdict = nextRequestState({
                  fromStatus,
                  action,
                  actorRole,
                  requiresReview,
                  awaiting,
                  claimable,
                });
                if (verdict.allowed) {
                  combinedPairs.add(`${fromStatus}:${action}`);
                  combinedEdges.add(
                    `${fromStatus}:${action}->${verdict.toStatus}:${String(verdict.awaitingAfter)}`,
                  );
                  if (!claimable) {
                    directedPairs.add(`${fromStatus}:${action}`);
                    directedEdges.add(
                      `${fromStatus}:${action}->${verdict.toStatus}:${String(verdict.awaitingAfter)}`,
                    );
                  }
                  expect(isRequestTerminal(fromStatus)).toBe(false);
                  if (verdict.toStatus === "submitted") {
                    expect(requiresReview).toBe(true);
                  }
                  expect(verdict.toStatus === "needs_input").toBe(
                    verdict.awaitingAfter !== null,
                  );
                }
              }
            }
          }
        }
      }
    }

    expect(totalCombinations).toBe(7560);
    expect(directedPairs.size).toBe(18);
    expect(directedEdges.size).toBe(21);
    expect(combinedPairs.size).toBe(23);
    expect(combinedEdges.size).toBe(26);

    expect(
      nextRequestState({
        fromStatus: "needs_input",
        action: "provide_input",
        actorRole: "requester",
        requiresReview: true,
        awaiting: "assignee",
        claimable: false,
      }),
    ).toEqual({ allowed: false, errorCode: "invalid_transition" });

    expect(
      nextRequestState({
        fromStatus: "requested",
        action: "accept",
        actorRole: "requester",
        requiresReview: false,
        awaiting: null,
        claimable: false,
      }),
    ).toEqual({ allowed: false, errorCode: "forbidden_actor" });

    expect(
      nextRequestState({
        fromStatus: "requested",
        action: "accept",
        actorRole: "assignee",
        requiresReview: false,
        awaiting: null,
        claimable: true,
      }),
    ).toEqual({ allowed: false, errorCode: "invalid_transition" });

    expect(
      nextRequestState({
        fromStatus: "requested",
        action: "claim",
        actorRole: "candidate",
        requiresReview: false,
        awaiting: null,
        claimable: true,
      }),
    ).toEqual({
      allowed: true,
      toStatus: "accepted",
      awaitingAfter: null,
      needsCounterpartActive: true,
      messageKind: "event",
    });

    expect(
      nextRequestState({
        fromStatus: "needs_input",
        action: "respond",
        actorRole: "assignee",
        requiresReview: false,
        awaiting: "requester",
        claimable: true,
      }),
    ).toEqual({ allowed: false, errorCode: "invalid_transition" });

    expect(
      nextRequestState({
        fromStatus: "needs_input",
        action: "fail",
        actorRole: "assignee",
        requiresReview: false,
        awaiting: "requester",
        claimable: true,
      }),
    ).toEqual({ allowed: false, errorCode: "invalid_transition" });

    expect(
      nextRequestState({
        fromStatus: "submitted",
        action: "expire",
        actorRole: "system",
        requiresReview: true,
        awaiting: null,
        claimable: false,
      }),
    ).toEqual({ allowed: false, errorCode: "invalid_transition" });

    expect(
      nextRequestState({
        fromStatus: "submitted",
        action: "cancel",
        actorRole: "admin",
        requiresReview: true,
        awaiting: null,
        claimable: false,
      }),
    ).toEqual({
      allowed: true,
      toStatus: "cancelled",
      awaitingAfter: null,
      needsCounterpartActive: false,
      messageKind: "event",
    });

    const now = new Date("2026-12-08T12:00:00.000Z");
    const past = new Date("2026-12-08T11:59:59.000Z");
    const future = new Date("2026-12-08T12:01:00.000Z");
    for (const status of REQUEST_STATUS_VALUES) {
      expect(isRequestOverdue(status, past, now)).toBe(
        isRequestExpirable(status),
      );
      expect(isRequestOverdue(status, future, now)).toBe(false);
    }
  });

  test("[control:b11-message-shape] rejects forged request_ref blocks in send/edit inputs while accepting stored union blocks on reads", () => {
    const convId = randomUUID();
    const msgId = randomUUID();
    const senderId = randomUUID();
    const reqId = randomUUID();
    const requestRefBlock = {
      type: "request_ref",
      requestId: reqId,
      action: "create",
      status: "requested",
    } as const;

    const sendWithRef = Schema.decodeUnknownExit(SendMessageInputSchema)({
      conversationId: convId,
      idempotencyKey: "k-forge-1",
      blocks: [{ type: "text", text: "Hello" }, requestRefBlock],
    });
    expect(Exit.isFailure(sendWithRef)).toBe(true);

    const editWithRef = Schema.decodeUnknownExit(EditMessageInputSchema)({
      conversationId: convId,
      messageId: msgId,
      blocks: [{ type: "text", text: "Hello" }, requestRefBlock],
    });
    expect(Exit.isFailure(editWithRef)).toBe(true);

    const liveMsg = Schema.decodeUnknownSync(ConversationMessageSchema)({
      labels: [],
      status: "live",
      id: msgId,
      conversationId: convId,
      senderParticipantId: senderId,
      senderDisplayName: "Alice",
      sequence: "7",
      kind: "request",
      requestId: reqId,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: reqId,
      causationId: null,
      postedAt: "2026-12-08T12:00:00.000Z",
      threadRootMessageId: null,
      syncExternal: true,
      broadcastToChannel: false,
      replyCount: 0,
      latestReplyAt: null,
      revisionCount: 0,
      editedAt: null,
      deletedAt: null,
      blocks: [{ type: "text", text: "Request: Ship" }, requestRefBlock],
      mentions: [],
      senderHandle: "alice",
      latestReply: null,
    });
    expect(liveMsg.status).toBe("live");
    expect(liveMsg.kind).toBe("request");
    expect(liveMsg.blocks.length).toBe(2);

    const searchHit = Schema.decodeUnknownSync(SearchMessageHitSchema)({
      messageId: msgId,
      conversationId: convId,
      conversationKind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      senderParticipantId: senderId,
      senderDisplayName: "Alice",
      sequence: "7",
      kind: "event",
      requestId: reqId,
      handoffId: null,
      knowledgeRequestId: null,
      correlationId: reqId,
      causationId: msgId,
      threadRootMessageId: msgId,
      broadcastToChannel: false,
      postedAt: "2026-12-08T12:00:00.000Z",
      editedAt: null,
      snippet: "Accepted request: Ship",
      blocks: [
        { type: "text", text: "Accepted request: Ship" },
        requestRefBlock,
      ],
      mentions: [],
    });
    expect(searchHit.kind).toBe("event");
    expect(searchHit.blocks.length).toBe(2);
  });

  test("validates request list keyset cursors and command boundaries", () => {
    const parsedId = parseRequestId(randomUUID());
    expect(parsedId.ok).toBe(true);
    if (!parsedId.ok) return;

    const createdAt = "2026-12-08T12:34:56.789123Z";
    const encoded = encodeRequestListCursor({ createdAt, id: parsedId.value });
    const decoded = decodeRequestListCursor(encoded);
    expect(decoded).toEqual({
      ok: true,
      value: { createdAt, id: parsedId.value },
    });

    for (const bad of [
      "",
      "not-valid-base64!",
      Buffer.from("{}", "utf8").toString("base64url"),
      Buffer.from(
        JSON.stringify({ createdAt: "bad-date", id: parsedId.value }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          createdAt: "2026-02-31T00:00:00Z",
          id: parsedId.value,
        }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          createdAt: "2026-04-31T00:00:00Z",
          id: parsedId.value,
        }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          createdAt: "2025-02-29T00:00:00Z",
          id: parsedId.value,
        }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          createdAt: "0000-01-01T00:00:00Z",
          id: parsedId.value,
        }),
        "utf8",
      ).toString("base64url"),
      Buffer.from(
        JSON.stringify({
          createdAt,
          id: parsedId.value,
          extra: 1,
        }),
        "utf8",
      ).toString("base64url"),
    ]) {
      expect(decodeRequestListCursor(bad).ok).toBe(false);
    }

    const leapEncoded = encodeRequestListCursor({
      createdAt: "2024-02-29T23:59:59.999999Z",
      id: parsedId.value,
    });
    expect(decodeRequestListCursor(leapEncoded)).toEqual({
      ok: true,
      value: {
        createdAt: "2024-02-29T23:59:59.999999Z",
        id: parsedId.value,
      },
    });

    const badCursorExit = Effect.runSyncExit(
      parseListRequestsQuery({ cursor: "not-a-cursor" }),
    );
    expect(Exit.isFailure(badCursorExit)).toBe(true);

    const maxCreate = Effect.runSync(
      parseCreateRequestCommand({
        conversationId: randomUUID(),
        assigneeParticipantId: randomUUID(),
        title: "t".repeat(MAX_REQUEST_TITLE_CODE_POINTS),
        body: "b".repeat(MAX_REQUEST_BODY_CODE_POINTS),
        input: { payload: "x".repeat(MAX_REQUEST_INPUT_BYTES - 100) },
        expiresInSeconds: MAX_REQUEST_TTL_SECONDS,
        idempotencyKey: "k-max",
      }),
    );
    expect(maxCreate.title.length).toBe(MAX_REQUEST_TITLE_CODE_POINTS);
    expect(maxCreate.expiresInSeconds).toBe(MAX_REQUEST_TTL_SECONDS);

    const tooSmallTtl = Effect.runSyncExit(
      parseCreateRequestCommand({
        conversationId: randomUUID(),
        assigneeParticipantId: randomUUID(),
        title: "T",
        body: "B",
        expiresInSeconds: MIN_REQUEST_TTL_SECONDS - 1,
        idempotencyKey: "k-small-ttl",
      }),
    );
    expect(Exit.isFailure(tooSmallTtl)).toBe(true);

    const hugeInput = Effect.runSyncExit(
      parseCreateRequestCommand({
        conversationId: randomUUID(),
        assigneeParticipantId: randomUUID(),
        title: "T",
        body: "B",
        input: { big: "x".repeat(MAX_REQUEST_INPUT_BYTES + 1) },
        idempotencyKey: "k-big-input",
      }),
    );
    expect(Exit.isFailure(hugeInput)).toBe(true);

    const maxRespond = Effect.runSync(
      parseRespondToRequestCommand({
        requestId: parsedId.value,
        idempotencyKey: "k-resp",
        text: "r".repeat(MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS),
        data: { blob: "y".repeat(MAX_REQUEST_RESPONSE_DATA_BYTES - 100) },
      }),
    );
    expect(maxRespond.responseText?.length).toBe(
      MAX_REQUEST_RESPONSE_TEXT_CODE_POINTS,
    );

    const maxReturn = Effect.runSync(
      parseReturnRequestCommand({
        requestId: parsedId.value,
        idempotencyKey: "k-ret",
        feedback: "f".repeat(MAX_REQUEST_NOTE_CODE_POINTS),
        expiresInSeconds: MIN_REQUEST_TTL_SECONDS,
      }),
    );
    expect(maxReturn.note?.length).toBe(MAX_REQUEST_NOTE_CODE_POINTS);

    const adminCancel = Effect.runSync(
      parseAdminCancelRequestCommand({
        requestId: parsedId.value,
        idempotencyKey: "k-admin",
      }),
    );
    expect(adminCancel.reason).toBeNull();

    const pSelf = parseParticipantId(randomUUID());
    const pOther = parseParticipantId(randomUUID());
    expect(pSelf.ok && pOther.ok).toBe(true);
    if (!pSelf.ok || !pOther.ok) return;

    const selfDirectExit = Effect.runSyncExit(
      validateCreateRequestParticipants(pSelf.value, pSelf.value),
    );
    expect(Exit.isFailure(selfDirectExit)).toBe(true);
    const distinctDirectExit = Effect.runSyncExit(
      validateCreateRequestParticipants(pSelf.value, pOther.value),
    );
    expect(Exit.isSuccess(distinctDirectExit)).toBe(true);

    const selfCmdExit = Effect.runSyncExit(
      parseCreateRequestCommand(
        {
          conversationId: randomUUID(),
          assigneeParticipantId: pSelf.value,
          title: "Self task",
          body: "Cannot assign to self",
          idempotencyKey: "k-self-domain",
        },
        pSelf.value,
      ),
    );
    expect(Exit.isFailure(selfCmdExit)).toBe(true);

    const okCmdWithRequester = Effect.runSyncExit(
      parseCreateRequestCommand(
        {
          conversationId: randomUUID(),
          assigneeParticipantId: pOther.value,
          title: "Delegated task",
          body: "Valid distinct assignee",
          idempotencyKey: "k-ok-domain",
        },
        pSelf.value,
      ),
    );
    expect(Exit.isSuccess(okCmdWithRequester)).toBe(true);

    const poolCreate = Effect.runSync(
      parseCreateRequestCommand(
        {
          conversationId: randomUUID(),
          claimable: true,
          requiredCapabilities: ["TypeScript", "postgres", "typescript"],
          title: "Open pool task",
          body: "Any capable worker can claim",
          idempotencyKey: "k-pool-1",
        },
        pSelf.value,
      ),
    );
    expect(poolCreate.assignment).toEqual({
      kind: "pool",
      requiredCapabilities: ["postgres", "typescript"],
    });

    const badBothMode = Effect.runSyncExit(
      parseCreateRequestCommand({
        conversationId: randomUUID(),
        assigneeParticipantId: pOther.value,
        claimable: true,
        title: "Ambiguous",
        body: "Both directed and pool",
        idempotencyKey: "k-pool-bad-both",
      }),
    );
    expect(Exit.isFailure(badBothMode)).toBe(true);

    const badNeitherMode = Effect.runSyncExit(
      parseCreateRequestCommand({
        conversationId: randomUUID(),
        title: "Missing assignment",
        body: "Neither directed nor pool",
        idempotencyKey: "k-pool-bad-none",
      }),
    );
    expect(Exit.isFailure(badNeitherMode)).toBe(true);

    const badDirectedCaps = Effect.runSyncExit(
      parseCreateRequestCommand({
        conversationId: randomUUID(),
        assigneeParticipantId: pOther.value,
        requiredCapabilities: ["postgres"],
        title: "Directed with caps",
        body: "Not allowed",
        idempotencyKey: "k-pool-bad-caps",
      }),
    );
    expect(Exit.isFailure(badDirectedCaps)).toBe(true);

    const claimCmd = Effect.runSync(
      parseClaimRequestCommand({
        requestId: parsedId.value,
        leaseSeconds: MIN_REQUEST_CLAIM_LEASE_SECONDS,
        idempotencyKey: "k-claim-1",
      }),
    );
    expect(claimCmd.leaseSeconds).toBe(MIN_REQUEST_CLAIM_LEASE_SECONDS);

    const badLeaseLow = Effect.runSyncExit(
      parseClaimRequestCommand({
        requestId: parsedId.value,
        leaseSeconds: MIN_REQUEST_CLAIM_LEASE_SECONDS - 1,
        idempotencyKey: "k-claim-low",
      }),
    );
    expect(Exit.isFailure(badLeaseLow)).toBe(true);

    const renewCmd = Effect.runSync(
      parseRenewRequestLeaseCommand({
        requestId: parsedId.value,
        leaseToken: 2,
        leaseSeconds: MAX_REQUEST_CLAIM_LEASE_SECONDS,
      }),
    );
    expect(renewCmd.leaseToken).toBe(2);
    expect(renewCmd.leaseSeconds).toBe(MAX_REQUEST_CLAIM_LEASE_SECONDS);

    const releaseCmd = Effect.runSync(
      parseReleaseRequestCommand({
        requestId: parsedId.value,
        leaseToken: 2,
        reason: "Handing back to pool",
        idempotencyKey: "k-rel-1",
      }),
    );
    expect(releaseCmd.leaseToken).toBe(2);
    expect(releaseCmd.note).toBe("Handing back to pool");

    const claimableList = Effect.runSync(
      parseListRequestsQuery({
        role: "claimable",
        matchCapabilities: true,
      }),
    );
    expect(claimableList.role).toBe("claimable");
    expect(claimableList.matchCapabilities).toBe(true);
  });
});
