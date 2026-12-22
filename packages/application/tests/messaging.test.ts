import { ContactBudget } from "../src";
import { randomUUID } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseMessageId,
  parseOutboxId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  Forbidden,
  StorageUnavailable,
  Unauthenticated,
  type PostedMessage,
  type SendMessage,
} from "@nech/domain";
import { Cause, Effect, Exit, Layer } from "effect";
import {
  MessagingService,
  MessagingServiceLive,
  ParticipantInvocation,
  sendMessage,
  UnitOfWork,
  type MessageTransactionScope,
} from "../src";

async function makeVerifiedMachinePrincipal(): Promise<ParticipantPrincipal> {
  const workspaceId = randomUUID();
  const participantId = randomUUID();
  const connectionId = randomUUID();
  const credentialId = randomUUID();
  const rawToken = `nech_app_test_${randomUUID()}`;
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
          scopes: ["messages:send", "messages:read"],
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

  const ws = parseWorkspaceId(workspaceId);
  if (!ws.ok) throw new Error(ws.error);
  const auth = await authenticateBearerToken(store, rawToken, ws.value);
  if (!auth.ok) throw new Error(auth.error.reason);
  return auth.value;
}

describe("packages/application MessagingService and UnitOfWork seam", () => {
  test("sendMessage executes inside one UnitOfWork transaction using the invocation principal", async () => {
    const principal = await makeVerifiedMachinePrincipal();
    const conv = parseConversationId(randomUUID());
    const key = parseIdempotencyKey("app-seam-1");
    const msgId = parseMessageId(randomUUID());
    const outboxId = parseOutboxId(randomUUID());
    expect(conv.ok && key.ok && msgId.ok && outboxId.ok).toBe(true);
    if (!conv.ok || !key.ok || !msgId.ok || !outboxId.ok) return;

    const command: SendMessage = {
      _tag: "SendMessage",
      conversationId: conv.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Through application seam" }],
    };

    const recordedPrincipals: ParticipantPrincipal[] = [];
    let txCalls = 0;

    const posted: PostedMessage = {
      id: msgId.value,
      conversationId: conv.value,
      sequence: 1n,
      postedAt: new Date("2026-12-03T06:00:00.000Z"),
      outboxId: outboxId.value,
      inboxCount: 1,
      replayed: false,
      threadRootMessageId: null,
      broadcastToChannel: false,
      mentionParticipantIds: [],
    };

    const stubScope = (
      appendResult: ReturnType<MessageTransactionScope["appendMessage"]>,
    ): MessageTransactionScope => {
      const notUsed = () =>
        Effect.fail(new Forbidden({ reason: "not used in send test" }));
      return {
        appendMessage: () => appendResult,
        editMessage: notUsed,
        deleteMessage: notUsed,
        listConversationMessages: notUsed,
        listThreadMessages: notUsed,
        listMessageRevisions: notUsed,
        searchMessages: notUsed,
        markConversationRead: notUsed,
        pollInbox: notUsed,
        loadWorkspaceShell: notUsed,
        issueWorkspaceInvite: notUsed,
        listWorkspaceInvites: notUsed,
        revokeWorkspaceInvite: notUsed,
        renameWorkspace: notUsed,
        createChannel: notUsed,
        updateChannel: notUsed,
        archiveChannel: notUsed,
        joinChannel: notUsed,
        leaveConversation: notUsed,
        addConversationMember: notUsed,
        removeConversationMember: notUsed,
        updateChannelMemberRole: notUsed,
        getChannelInstructions: notUsed,
        publishChannelInstructions: notUsed,
        createDirectMessage: notUsed,
        issueStreamTicket: notUsed,
      };
    };

    const stubUow = Layer.succeed(UnitOfWork, {
      transaction: (txPrincipal, run) => {
        txCalls += 1;
        recordedPrincipals.push(txPrincipal);
        return run(stubScope(Effect.succeed(posted)));
      },
      readSnapshot: () =>
        Effect.fail(
          new StorageUnavailable({ reason: "not used in send test" }),
        ),
    });

    const result = await Effect.runPromise(
      sendMessage(command).pipe(
        Effect.provide(stubUow),
        Effect.provide(
          Layer.succeed(ContactBudget, {
            now: () => new Date(0),
            consume: () => Effect.die(new Error("unexpected contact charge")),
          }),
        ),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(principal),
        }),
      ),
    );

    expect(result).toEqual(posted);
    expect(txCalls).toBe(1);
    expect(recordedPrincipals).toEqual([principal]);

    const viaService = await Effect.runPromise(
      Effect.gen(function* () {
        const svc = yield* MessagingService;
        return yield* svc.send(command);
      }).pipe(
        Effect.provide(Layer.provide(MessagingServiceLive, stubUow)),
        Effect.provide(
          Layer.succeed(ContactBudget, {
            now: () => new Date(0),
            consume: () => Effect.die(new Error("unexpected contact charge")),
          }),
        ),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(principal),
        }),
      ),
    );

    expect(viaService).toEqual(posted);
    expect(txCalls).toBe(2);
  });

  test("propagates Unauthenticated without opening a UnitOfWork transaction and propagates Forbidden from repository", async () => {
    const conv = parseConversationId(randomUUID());
    const key = parseIdempotencyKey("app-seam-err");
    expect(conv.ok && key.ok).toBe(true);
    if (!conv.ok || !key.ok) return;

    const command: SendMessage = {
      _tag: "SendMessage",
      conversationId: conv.value,
      idempotencyKey: key.value,
      blocks: [{ type: "text", text: "Must fail" }],
    };

    let txCalls = 0;
    const forbiddenScope = (): MessageTransactionScope => {
      const deny = () => Effect.fail(new Forbidden({ reason: "not a member" }));
      return {
        appendMessage: deny,
        editMessage: deny,
        deleteMessage: deny,
        listConversationMessages: deny,
        listThreadMessages: deny,
        listMessageRevisions: deny,
        searchMessages: deny,
        markConversationRead: deny,
        pollInbox: deny,
        loadWorkspaceShell: deny,
        issueWorkspaceInvite: deny,
        listWorkspaceInvites: deny,
        revokeWorkspaceInvite: deny,
        renameWorkspace: deny,
        createChannel: deny,
        updateChannel: deny,
        archiveChannel: deny,
        joinChannel: deny,
        leaveConversation: deny,
        addConversationMember: deny,
        removeConversationMember: deny,
        updateChannelMemberRole: deny,
        getChannelInstructions: deny,
        publishChannelInstructions: deny,
        createDirectMessage: deny,
        issueStreamTicket: deny,
      };
    };

    const forbiddenUow = Layer.succeed(UnitOfWork, {
      transaction: (_txPrincipal, run) => {
        txCalls += 1;
        return run(forbiddenScope());
      },
      readSnapshot: () =>
        Effect.fail(
          new StorageUnavailable({ reason: "not used in send test" }),
        ),
    });

    const unauthExit = await Effect.runPromiseExit(
      sendMessage(command).pipe(
        Effect.provide(forbiddenUow),
        Effect.provide(
          Layer.succeed(ContactBudget, {
            now: () => new Date(0),
            consume: () => Effect.die(new Error("unexpected contact charge")),
          }),
        ),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.fail(
            new Unauthenticated({ reason: "missing bearer token" }),
          ),
        }),
      ),
    );
    expect(Exit.isFailure(unauthExit)).toBe(true);
    expect(txCalls).toBe(0);
    if (Exit.isFailure(unauthExit)) {
      const failure = Cause.findFail(unauthExit.cause);
      expect(failure._tag).toBe("Success");
      if (failure._tag === "Success") {
        expect(failure.success.error._tag).toBe("Unauthenticated");
      }
    }

    const principal = await makeVerifiedMachinePrincipal();
    const forbiddenExit = await Effect.runPromiseExit(
      sendMessage(command).pipe(
        Effect.provide(forbiddenUow),
        Effect.provide(
          Layer.succeed(ContactBudget, {
            now: () => new Date(0),
            consume: () => Effect.die(new Error("unexpected contact charge")),
          }),
        ),
        Effect.provideService(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(principal),
        }),
      ),
    );
    expect(Exit.isFailure(forbiddenExit)).toBe(true);
    expect(txCalls).toBe(1);
    if (Exit.isFailure(forbiddenExit)) {
      const failure = Cause.findFail(forbiddenExit.cause);
      expect(failure._tag).toBe("Success");
      if (failure._tag === "Success") {
        expect(failure.success.error._tag).toBe("Forbidden");
      }
    }
  });
});
