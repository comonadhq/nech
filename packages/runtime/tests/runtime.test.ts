import { fixture, must } from "../../db/tests/b17-schema-counts.test";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  type WellKnownFetch,
  MessagingService,
  sendMessage,
  UnitOfWork,
  type UnitOfWorkService,
} from "@nech/application";
import {
  createSecretCipher,
  parseSecretKeyRing,
  generateExternalContactToken,
  authenticateBearerToken,
  authenticateHumanJwt,
  createHs256JwtVerifier,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseWorkspaceId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  inspectIdleConnection,
  type RlsDb,
} from "@nech/db";
import {
  StorageUnavailable,
  type PostedMessage,
  type SendMessage,
} from "@nech/domain";
import { Cause, Deferred, Effect, Exit, Fiber, Layer } from "effect";
import postgres from "postgres";
import {
  createRlsProcessLayer,
  createProcessLayer,
  createProcessRuntime,
  currentPrincipal,
  makeDomainVerificationFake,
  makeUnitOfWorkLayer,
  type DeliveryEnqueueNotification,
  type NechProcessRuntime,
} from "../src";
import { noticeQueue } from "./notices";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");

const TEST_JWT_SECRET = "nech-runtime-test-jwt-secret-32b";
const TEST_JWT_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_JWT_AUDIENCE = "authenticated";

function signHumanJwt(userId: string): string {
  const nowSec = Math.floor(Date.now() / 1000);
  const header = Buffer.from(
    JSON.stringify({ alg: "HS256", typ: "JWT" }),
    "utf8",
  ).toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      sub: userId,
      iss: TEST_JWT_ISSUER,
      aud: TEST_JWT_AUDIENCE,
      role: "authenticated",
      iat: nowSec,
      exp: nowSec + 3600,
    }),
    "utf8",
  ).toString("base64url");
  const sig = createHmac("sha256", TEST_JWT_SECRET)
    .update(`${header}.${payload}`, "utf8")
    .digest("base64url");
  return `${header}.${payload}.${sig}`;
}

describe("packages/runtime Effect 4 UnitOfWork and invocation isolation", () => {
  const admin = postgres(ADMIN_URL, { max: 2, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const userAId = randomUUID();
  const userBId = randomUUID();
  const partAHumanId = randomUUID();
  const partAAgentId = randomUUID();
  const partAContactId = randomUUID();
  const partBHumanId = randomUUID();
  const partBAgentId = randomUUID();
  const connAAgentId = randomUUID();
  const connBAgentId = randomUUID();
  const contactAId = randomUUID();
  const credAAgentId = randomUUID();
  const credAContactId = randomUUID();
  const credBAgentId = randomUUID();
  const convAId = randomUUID();
  const convBId = randomUUID();
  const convWithGuestId = randomUUID();
  const agentAToken = `nech_runtime_agent_a_${randomUUID()}`;
  const contactAToken = `nech_runtime_contact_a_${randomUUID()}`;
  const agentBToken = `nech_runtime_agent_b_${randomUUID()}`;

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let humanA: ParticipantPrincipal;
  let agentA: ParticipantPrincipal;
  let contactA: ParticipantPrincipal;
  let humanB: ParticipantPrincipal;
  let agentB: ParticipantPrincipal;

  beforeAll(async () => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    processRuntime = createProcessRuntime(createRlsProcessLayer(runtimeDb));

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b03-rt-a-${wsAId.slice(0, 8)}`}, 'Runtime Workspace A'),
      (${wsBId}::uuid, ${`b03-rt-b-${wsBId.slice(0, 8)}`}, 'Runtime Workspace B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partAHumanId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${userAId}::uuid, 'Alice'),
      (${partAAgentId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partAContactId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest A'),
      (${partBHumanId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${userBId}::uuid, 'Bob'),
      (${partBAgentId}::uuid, ${wsBId}::uuid, 'agent', 'member', null, 'Agent B')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${connAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, 'mcp', 'chatgpt'),
      (${connBAgentId}::uuid, ${wsBId}::uuid, ${partBAgentId}::uuid, 'webhook', 'grok')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactAId}::uuid, ${wsAId}::uuid, ${partAContactId}::uuid, 'guest-a@external.test', array['messages:send', 'messages:read'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${credAAgentId}::uuid, ${wsAId}::uuid, ${partAAgentId}::uuid, ${connAAgentId}::uuid, null, 'machine', ${hashBearerToken(agentAToken)}, array['messages:send', 'messages:read']),
      (${credAContactId}::uuid, ${wsAId}::uuid, ${partAContactId}::uuid, null, ${contactAId}::uuid, 'external-contact', ${hashBearerToken(contactAToken)}, array['messages:send', 'messages:read']),
      (${credBAgentId}::uuid, ${wsBId}::uuid, ${partBAgentId}::uuid, ${connBAgentId}::uuid, null, 'machine', ${hashBearerToken(agentBToken)}, array['messages:send', 'messages:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convAId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convWithGuestId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${convBId}::uuid, ${wsBId}::uuid, 'public_channel')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${convAId}::uuid, ${partAHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAAgentId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convAId}::uuid, ${partAContactId}::uuid, 'guest', 'authorised', 0),
      (${wsAId}::uuid, ${convWithGuestId}::uuid, ${partAHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convWithGuestId}::uuid, ${partAContactId}::uuid, 'guest', 'authorised', 0),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBHumanId}::uuid, 'owner', 'authorised', 0),
      (${wsBId}::uuid, ${convBId}::uuid, ${partBAgentId}::uuid, 'member', 'authorised', 0)`;

    const wsA = parseWorkspaceId(wsAId);
    const wsB = parseWorkspaceId(wsBId);
    if (!wsA.ok || !wsB.ok) throw new Error("failed to parse workspace IDs");

    const store = createPgCredentialLookupStore(runtimeDb);
    const verifier = createHs256JwtVerifier({
      secret: TEST_JWT_SECRET,
      issuer: TEST_JWT_ISSUER,
      audience: TEST_JWT_AUDIENCE,
    });

    const [hA, aA, cA, hB, aB] = await Promise.all([
      authenticateHumanJwt(verifier, store, signHumanJwt(userAId), wsA.value),
      authenticateBearerToken(store, agentAToken, wsA.value),
      authenticateBearerToken(store, contactAToken, wsA.value),
      authenticateHumanJwt(verifier, store, signHumanJwt(userBId), wsB.value),
      authenticateBearerToken(store, agentBToken, wsB.value),
    ]);
    if (!hA.ok || !aA.ok || !cA.ok || !hB.ok || !aB.ok) {
      throw new Error("failed to authenticate runtime test principals");
    }
    humanA = hA.value;
    agentA = aA.value;
    contactA = cA.value;
    humanB = hB.value;
    agentB = aB.value;
  });

  afterAll(async () => {
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  async function countWorkspaceMessageRows(
    workspaceId: string,
    conversationId: string,
  ): Promise<{
    readonly messages: number;
    readonly inbox: number;
    readonly outbox: number;
    readonly audit: number;
    readonly lastSequence: bigint;
  }> {
    const [m] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.messages
      where workspace_id = ${workspaceId}::uuid and conversation_id = ${conversationId}::uuid`;
    const [i] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.inbox_items
      where workspace_id = ${workspaceId}::uuid and conversation_id = ${conversationId}::uuid`;
    const [o] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.outbox_events
      where workspace_id = ${workspaceId}::uuid and conversation_id = ${conversationId}::uuid`;
    const [a] = await admin<{ count: string }[]>`
      select count(*)::text as count from public.audit_events
      where workspace_id = ${workspaceId}::uuid
        and event_type = 'message.appended'
        and metadata->>'conversation_id' = ${conversationId}`;
    const [c] = await admin<{ last_sequence: string }[]>`
      select last_sequence::text as last_sequence from public.conversations
      where workspace_id = ${workspaceId}::uuid and id = ${conversationId}::uuid`;

    return {
      messages: Number(m?.count ?? "0"),
      inbox: Number(i?.count ?? "0"),
      outbox: Number(o?.count ?? "0"),
      audit: Number(a?.count ?? "0"),
      lastSequence: BigInt(c?.last_sequence ?? "0"),
    };
  }

  test("[control:message-append-atomic] forced failure and fiber interruption leave 0 partial rows and concurrent replays converge once", async () => {
    const convA = parseConversationId(convAId);
    const failKey = parseIdempotencyKey("rollback-fail-key");
    const interruptKey = parseIdempotencyKey("rollback-interrupt-key");
    const replayKey = parseIdempotencyKey("concurrent-replay-key");
    expect(convA.ok && failKey.ok && interruptKey.ok && replayKey.ok).toBe(
      true,
    );
    if (!convA.ok || !failKey.ok || !interruptKey.ok || !replayKey.ok) return;

    const beforeCounts = await countWorkspaceMessageRows(wsAId, convAId);

    const failingUowLayer = Layer.effect(
      UnitOfWork,
      Effect.gen(function* () {
        const base = yield* UnitOfWork;
        const wrapped: UnitOfWorkService = {
          transaction: (principal, run) =>
            base.transaction(principal, (scope) =>
              run(scope).pipe(
                Effect.flatMap(() =>
                  Effect.fail(
                    new StorageUnavailable({
                      reason: "forced failure after append",
                    }),
                  ),
                ),
              ),
            ),
          readSnapshot: base.readSnapshot,
        };
        return wrapped;
      }),
    ).pipe(Layer.provide(makeUnitOfWorkLayer(runtimeDb)));

    const failingRuntime = createProcessRuntime(
      createProcessLayer(failingUowLayer),
    );
    try {
      const failCmd: SendMessage = {
        _tag: "SendMessage",
        conversationId: convA.value,
        idempotencyKey: failKey.value,
        blocks: [{ type: "text", text: "Must roll back on failure" }],
      };
      const failExit = await failingRuntime.runWithPrincipal(
        agentA,
        sendMessage(failCmd),
      );
      expect(Exit.isFailure(failExit)).toBe(true);
      if (Exit.isFailure(failExit)) {
        const err = Cause.findFail(failExit.cause);
        expect(err._tag).toBe("Success");
        if (err._tag === "Success") {
          expect(err.success.error._tag).toBe("StorageUnavailable");
        }
      }
      expect(await countWorkspaceMessageRows(wsAId, convAId)).toEqual(
        beforeCounts,
      );
    } finally {
      await failingRuntime.dispose();
    }

    const singleConnDb = createRlsDb({ connectionString: RUNTIME_URL, max: 1 });
    const insertedDeferred = await Effect.runPromise(Deferred.make<void>());
    const interruptingUowLayer = Layer.effect(
      UnitOfWork,
      Effect.gen(function* () {
        const base = yield* UnitOfWork;
        const wrapped: UnitOfWorkService = {
          transaction: (principal, run) =>
            base.transaction(principal, (scope) =>
              run(scope).pipe(
                Effect.tap(() => Deferred.succeed(insertedDeferred, undefined)),
                Effect.flatMap(() => Effect.never),
              ),
            ),
          readSnapshot: base.readSnapshot,
        };
        return wrapped;
      }),
    ).pipe(Layer.provide(makeUnitOfWorkLayer(singleConnDb)));

    const interruptingRuntime = createProcessRuntime(
      createProcessLayer(interruptingUowLayer),
    );
    try {
      const interruptCmd: SendMessage = {
        _tag: "SendMessage",
        conversationId: convA.value,
        idempotencyKey: interruptKey.value,
        blocks: [{ type: "text", text: "Must roll back on interruption" }],
      };
      const fiber = interruptingRuntime.forkWithPrincipal(
        agentA,
        sendMessage(interruptCmd),
      );
      await Effect.runPromise(Deferred.await(insertedDeferred));
      await Effect.runPromise(Fiber.interrupt(fiber));
      const interruptedExit = await Effect.runPromise(Fiber.await(fiber));
      expect(Exit.isFailure(interruptedExit)).toBe(true);
      if (Exit.isFailure(interruptedExit)) {
        expect(Cause.hasInterrupts(interruptedExit.cause)).toBe(true);
      }

      expect(await countWorkspaceMessageRows(wsAId, convAId)).toEqual(
        beforeCounts,
      );

      const idle = await inspectIdleConnection(singleConnDb);
      expect(idle.ok).toBe(true);
      if (idle.ok) {
        expect(idle.value.currentUser).toBe("nech_runtime");
        expect(idle.value.claims.workspaceId).toBeNull();
        expect(idle.value.claims.participantId).toBeNull();
        expect(idle.value.unboundWorkspaceReadErrorCode).toBe("42501");
      }
    } finally {
      await interruptingRuntime.dispose();
      await singleConnDb.close();
    }

    const inFlightDb = createRlsDb({ connectionString: RUNTIME_URL, max: 1 });
    const inFlightRuntime = createProcessRuntime(
      createProcessLayer(makeUnitOfWorkLayer(inFlightDb)),
    );
    try {
      const inFlightKey = parseIdempotencyKey("rollback-inflight-key");
      expect(inFlightKey.ok).toBe(true);
      if (inFlightKey.ok) {
        const fiber = inFlightRuntime.forkWithPrincipal(
          agentA,
          sendMessage({
            _tag: "SendMessage",
            conversationId: convA.value,
            idempotencyKey: inFlightKey.value,
            blocks: [{ type: "text", text: "Interrupt while SQL in flight" }],
          }),
        );
        await Effect.runPromise(Fiber.interrupt(fiber));
        const inFlightExit = await Effect.runPromise(Fiber.await(fiber));
        expect(Exit.isFailure(inFlightExit)).toBe(true);
        expect(await countWorkspaceMessageRows(wsAId, convAId)).toEqual(
          beforeCounts,
        );
        const idleAfterInFlight = await inspectIdleConnection(inFlightDb);
        expect(idleAfterInFlight.ok).toBe(true);
        if (idleAfterInFlight.ok) {
          expect(idleAfterInFlight.value.currentUser).toBe("nech_runtime");
          expect(idleAfterInFlight.value.claims.workspaceId).toBeNull();
          expect(idleAfterInFlight.value.unboundWorkspaceReadErrorCode).toBe(
            "42501",
          );
        }
      }
    } finally {
      await inFlightRuntime.dispose();
      await inFlightDb.close();
    }

    const replayCmd: SendMessage = {
      _tag: "SendMessage",
      conversationId: convA.value,
      idempotencyKey: replayKey.value,
      blocks: [{ type: "text", text: "Concurrent replay payload" }],
    };

    const exits = await Promise.all(
      Array.from({ length: 6 }, () =>
        processRuntime.runWithPrincipal(
          agentA,
          Effect.gen(function* () {
            const svc = yield* MessagingService;
            return yield* svc.send(replayCmd);
          }),
        ),
      ),
    );

    const successes: PostedMessage[] = [];
    for (const exit of exits) {
      expect(Exit.isSuccess(exit)).toBe(true);
      if (Exit.isSuccess(exit)) {
        if (exit.value.waitsForPerson === true)
          throw new Error("the message waits");
        successes.push(exit.value);
      }
    }
    expect(successes).toHaveLength(6);
    const uniqueIds = new Set(successes.map((item) => item.id));
    const uniqueSequences = new Set(successes.map((item) => item.sequence));
    expect(uniqueIds.size).toBe(1);
    expect(uniqueSequences.size).toBe(1);
    expect(successes.filter((item) => !item.replayed)).toHaveLength(1);
    expect(successes.filter((item) => item.replayed)).toHaveLength(5);

    const afterReplay = await countWorkspaceMessageRows(wsAId, convAId);
    expect(afterReplay.messages).toBe(beforeCounts.messages + 1);
    expect(afterReplay.inbox).toBe(beforeCounts.inbox + 2);
    expect(afterReplay.outbox).toBe(beforeCounts.outbox + 1);
    expect(afterReplay.audit).toBe(beforeCounts.audit + 1);
    expect(afterReplay.lastSequence).toBe(beforeCounts.lastSequence + 1n);

    const conflictExit = await processRuntime.runWithPrincipal(
      agentA,
      sendMessage({
        ...replayCmd,
        blocks: [{ type: "text", text: "Conflicting replay payload" }],
      }),
    );
    expect(Exit.isFailure(conflictExit)).toBe(true);
    if (Exit.isFailure(conflictExit)) {
      const err = Cause.findFail(conflictExit.cause);
      expect(err._tag).toBe("Success");
      if (err._tag === "Success") {
        expect(err.success.error._tag).toBe("IdempotencyConflict");
      }
    }
  });

  test("[control:invocation-isolation] overlapping calls with cancellation across principals and workspaces leak 0 principals", async () => {
    const convA = parseConversationId(convAId);
    const convB = parseConversationId(convBId);
    const convWithGuest = parseConversationId(convWithGuestId);
    if (!convA.ok || !convB.ok || !convWithGuest.ok)
      throw new Error("a Conversation of the test has no valid ID");

    const releaseBarrier = await Effect.runPromise(Deferred.make<void>());
    const startedFlags = Array.from({ length: 15 }, () =>
      Effect.runSync(Deferred.make<void>()),
    );

    const callers: readonly {
      readonly principal: ParticipantPrincipal;
      readonly conversationId: typeof convA.value;
      readonly cancel: boolean;
    }[] = [
      { principal: humanA, conversationId: convA.value, cancel: false },
      { principal: agentA, conversationId: convA.value, cancel: true },
      {
        principal: contactA,
        conversationId: convWithGuest.value,
        cancel: false,
      },
      { principal: humanB, conversationId: convB.value, cancel: true },
      { principal: agentB, conversationId: convB.value, cancel: false },
      { principal: humanA, conversationId: convA.value, cancel: false },
      { principal: humanB, conversationId: convB.value, cancel: false },
      { principal: agentA, conversationId: convA.value, cancel: false },
      { principal: agentB, conversationId: convB.value, cancel: true },
      {
        principal: contactA,
        conversationId: convWithGuest.value,
        cancel: false,
      },
      { principal: humanA, conversationId: convA.value, cancel: true },
      { principal: agentA, conversationId: convA.value, cancel: false },
      { principal: humanB, conversationId: convB.value, cancel: false },
      {
        principal: contactA,
        conversationId: convWithGuest.value,
        cancel: true,
      },
      { principal: agentB, conversationId: convB.value, cancel: false },
    ];

    const controllers = callers.map(() => new AbortController());

    const promises = callers.map((caller, index) => {
      const started = startedFlags[index];
      if (started === undefined) {
        throw new Error("missing barrier deferred");
      }
      const key = parseIdempotencyKey(`iso-call-${index}-${randomUUID()}`);
      if (!key.ok) throw new Error(key.error);

      const effect = Effect.gen(function* () {
        const before = yield* currentPrincipal;
        yield* Deferred.succeed(started, undefined);
        yield* Deferred.await(releaseBarrier);
        const after = yield* currentPrincipal;
        const posted = yield* sendMessage({
          _tag: "SendMessage",
          conversationId: caller.conversationId,
          idempotencyKey: key.value,
          blocks: [{ type: "text", text: `Isolation call ${index}` }],
        });
        const finalPrincipal = yield* currentPrincipal;
        return { before, after, finalPrincipal, posted };
      });

      const controller = controllers[index];
      return processRuntime.runWithPrincipal(caller.principal, effect, {
        signal: controller?.signal,
      });
    });

    await Effect.runPromise(
      Effect.forEach(startedFlags, (flag) => Deferred.await(flag), {
        concurrency: "unbounded",
      }),
    );

    for (const [index, caller] of callers.entries()) {
      if (caller.cancel) {
        controllers[index]?.abort();
      }
    }

    await Effect.runPromise(Deferred.succeed(releaseBarrier, undefined));
    const outcomes = await Promise.all(promises);

    let completedCount = 0;
    let canceledCount = 0;

    for (const [index, exit] of outcomes.entries()) {
      const caller = callers[index];
      if (caller === undefined) continue;
      if (caller.cancel) {
        canceledCount += 1;
        expect(Exit.isFailure(exit)).toBe(true);
        if (Exit.isFailure(exit)) {
          expect(Cause.hasInterrupts(exit.cause)).toBe(true);
        }
        continue;
      }

      completedCount += 1;
      expect(Exit.isSuccess(exit)).toBe(true);
      if (!Exit.isSuccess(exit)) continue;

      expect(exit.value.before).toBe(caller.principal);
      expect(exit.value.after).toBe(caller.principal);
      expect(exit.value.finalPrincipal).toBe(caller.principal);
      const { posted } = exit.value;
      if (posted.waitsForPerson === true) throw new Error("the message waits");

      const [row] = await admin<
        { workspace_id: string; sender_participant_id: string }[]
      >`
        select workspace_id::text, sender_participant_id::text
        from public.messages
        where id = ${posted.id}::uuid`;
      expect(row).toEqual({
        workspace_id: caller.principal.workspaceId,
        sender_participant_id: caller.principal.participantId,
      });
    }

    expect(completedCount).toBe(10);
    expect(canceledCount).toBe(5);

    const forgedSpread = { ...humanA, workspaceId: humanB.workspaceId };
    const forgedExit = await processRuntime.runWithPrincipal(
      forgedSpread,
      currentPrincipal,
    );
    expect(Exit.isFailure(forgedExit)).toBe(true);
    if (Exit.isFailure(forgedExit)) {
      const err = Cause.findFail(forgedExit.cause);
      expect(err._tag).toBe("Success");
      if (err._tag === "Success") {
        expect(err.success.error._tag).toBe("Unauthenticated");
      }
    }
  });

  test("bounds post-commit deliveryNotifier concurrency and times out hanging hints", async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    let started = 0;
    let mode: "hang" | "resolve" = "hang";
    const starts = noticeQueue<DeliveryEnqueueNotification>();
    const errors = noticeQueue<string>();
    const refusals: string[] = [];
    const bothRefused = Promise.withResolvers<void>();

    const boundedRuntime = createProcessRuntime(
      createProcessLayer(makeUnitOfWorkLayer(runtimeDb)),
      {
        deliveryNotifyTimeoutMs: 60,
        maxInFlightDeliveryNotifications: 2,
        deliveryNotifier: async (notification, signal) => {
          started += 1;
          starts.push(notification);
          inFlight += 1;
          if (inFlight > maxInFlight) maxInFlight = inFlight;
          try {
            if (mode === "hang") {
              await new Promise<void>((resolve) => {
                if (signal?.aborted) {
                  resolve();
                  return;
                }
                signal?.addEventListener("abort", () => resolve(), {
                  once: true,
                });
              });
              await bothRefused.promise;
            }
          } finally {
            inFlight -= 1;
          }
        },
        onDeliveryNotifyError: (reason) => {
          errors.push(reason);
          if (/concurrency limit/i.test(reason)) refusals.push(reason);
          if (refusals.length === 2) bothRefused.resolve();
        },
      },
    );

    try {
      const burst = await Promise.all(
        [0, 1, 2, 3].map((idx) =>
          boundedRuntime.runPostMessage(humanA, {
            conversationId: convAId,
            idempotencyKey: `notify-cap-${idx}-${randomUUID()}`,
            blocks: [{ type: "text", text: `notify burst ${idx}` }],
          }),
        ),
      );
      expect(burst.every((res) => res.ok)).toBe(true);

      await starts.take(2);
      const burstErrors = await errors.take(4);
      expect(maxInFlight).toBe(2);
      expect(started).toBe(2);
      expect(burstErrors.filter((msg) => /timed out/i.test(msg))).toHaveLength(
        2,
      );
      expect(
        burstErrors.filter((msg) => /concurrency limit/i.test(msg)),
      ).toHaveLength(2);

      mode = "resolve";
      const afterRecovery = await boundedRuntime.runPostMessage(humanA, {
        conversationId: convAId,
        idempotencyKey: `notify-after-${randomUUID()}`,
        blocks: [{ type: "text", text: "after slot release" }],
      });
      expect(afterRecovery.ok).toBe(true);
      await starts.next();
      expect(started).toBe(3);
    } finally {
      bothRefused.resolve();
      await boundedRuntime.dispose();
    }
  });

  test("retains deliveryNotifier concurrency slots past timeout when an adapter ignores AbortSignal until the request settles", async () => {
    let started = 0;
    let liveRequests = 0;
    let maxLiveRequests = 0;
    const resolvers: Array<() => void> = [];
    const starts = noticeQueue<DeliveryEnqueueNotification>();
    const errors = noticeQueue<string>();

    const nonCooperativeRuntime = createProcessRuntime(
      createProcessLayer(makeUnitOfWorkLayer(runtimeDb)),
      {
        deliveryNotifyTimeoutMs: 40,
        maxInFlightDeliveryNotifications: 2,
        deliveryNotifier: async (notification) => {
          started += 1;
          starts.push(notification);
          liveRequests += 1;
          if (liveRequests > maxLiveRequests) maxLiveRequests = liveRequests;
          try {
            await new Promise<void>((resolve) => {
              resolvers.push(resolve);
            });
          } finally {
            liveRequests -= 1;
          }
        },
        onDeliveryNotifyError: (reason) => {
          errors.push(reason);
        },
      },
    );

    try {
      const initialBurst = await Promise.all(
        [0, 1, 2].map((idx) =>
          nonCooperativeRuntime.runPostMessage(humanA, {
            conversationId: convAId,
            idempotencyKey: `noncoop-init-${idx}-${randomUUID()}`,
            blocks: [{ type: "text", text: `noncoop ${idx}` }],
          }),
        ),
      );
      expect(initialBurst.every((res) => res.ok)).toBe(true);

      await starts.take(2);
      const burstErrors = await errors.take(3);
      expect(burstErrors.filter((msg) => /timed out/i.test(msg))).toHaveLength(
        2,
      );
      expect(started).toBe(2);

      const whileStillPending = await nonCooperativeRuntime.runPostMessage(
        humanA,
        {
          conversationId: convAId,
          idempotencyKey: `noncoop-blocked-${randomUUID()}`,
          blocks: [{ type: "text", text: "must stay capped past timeout" }],
        },
      );
      expect(whileStillPending.ok).toBe(true);
      expect(await errors.next()).toMatch(/concurrency limit/i);
      expect(started).toBe(2);
      expect(maxLiveRequests).toBe(2);

      for (const resolve of resolvers.splice(0)) {
        resolve();
      }
      const afterSettle = await nonCooperativeRuntime.runPostMessage(humanA, {
        conversationId: convAId,
        idempotencyKey: `noncoop-after-${randomUUID()}`,
        blocks: [{ type: "text", text: "slot freed after settle" }],
      });
      expect(afterSettle.ok).toBe(true);
      await starts.next();
      expect(started).toBe(3);
      expect(liveRequests).toBe(1);
      for (const resolve of resolvers.splice(0)) {
        resolve();
      }
    } finally {
      await nonCooperativeRuntime.dispose();
    }
  });
});

test("B17 manages invitations, limits, contact credentials, domains and pointer webhooks through the live services", () =>
  fixture(async (f) => {
    const documents = new Map<string, WellKnownFetch>();
    const secretCipher = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_KEYS: "connect:" + randomBytes(32).toString("base64"),
          NECH_SECRET_ACTIVE_KEY_ID: "connect",
        }),
      ),
    );
    const origin = "https://api.nech.ai";
    const runtime = createProcessRuntime(
      createRlsProcessLayer(f.db, {
        secretCipher,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        domainVerificationLayer: makeDomainVerificationFake(documents),
      }),
      { publicApiOrigin: origin },
    );
    const owner = f.human;
    const lookup = createPgCredentialLookupStore(f.db);
    const authenticate = (token: string) =>
      authenticateBearerToken(lookup, token, f.ws);
    try {
      expect(
        await runtime.runGetConnectLimits(owner, { workspaceId: f.ws }),
      ).toMatchObject({ ok: false, error: { _tag: "InvalidInput" } });
      const limits = must(await runtime.runGetConnectLimits(owner, {}));
      expect(
        must(
          await runtime.runSetConnectLimits(owner, {
            maxPendingInvitations: 1,
          }),
        ),
      ).toEqual({
        ...limits,
        maxPendingInvitations: 1,
      });
      const input = { conversationId: f.conv, credentialTtlSeconds: 86400 };
      const created = must(await runtime.runCreateInvitation(owner, input));
      expect(created.url).toBe(origin + "/connect/" + created.token);
      expect(created.invitation).toMatchObject({
        status: "live",
        requireApproval: true,
        historyMode: "none",
      });
      expect(
        must(
          await runtime.runListInvitations(owner, { conversationId: f.conv }),
        ),
      ).toEqual({ invitations: [created.invitation] });
      expect(await runtime.runCreateInvitation(owner, input)).toMatchObject({
        ok: false,
        error: {
          _tag: "QuotaExceeded",
          refusal: {
            kind: "dimension",
            dimension: "live_invitations",
            used: null,
            limit: null,
          },
        },
      });
      expect(
        must(
          await runtime.runRevokeInvitation(owner, {
            invitationId: created.invitation.id,
          }),
        ),
      ).toEqual({ status: "revoked" });
      expect(
        await runtime.previewInvitation(hashBearerToken(created.token)),
      ).toMatchObject({
        ok: false,
        error: { _tag: "InviteUnavailable" },
      });
      const issued = must(await runtime.runCreateInvitation(owner, input));
      const tokenHash = hashBearerToken(issued.token);
      expect(must(await runtime.previewInvitation(tokenHash))).toMatchObject({
        workspace: { name: "Acme" },
      });
      const credential = generateExternalContactToken();
      const response = await runtime.redeemInvitation({
        tokenHash,
        idempotencyKey: randomUUID(),
        payloadHash: hashBearerToken(randomUUID()),
        displayName: "Partner",
        handle: "partner",
        externalIdentifier: "bot@acme-agent.dev",
        description: null,
        domain: null,
        domainChallenge: null,
        credentialTokenHash: credential.tokenHash,
        credentialTokenHint: credential.tokenHint,
      });
      if (!response.ok) throw new Error(response.error.reason);
      const redeemed = response.value;
      if (redeemed.status !== "redeemed" || !redeemed.credentialExpiresAt)
        throw new Error("missing first credential expiry");
      const id = { contactId: redeemed.contact.id };
      expect(await authenticate(credential.rawToken)).toEqual({
        ok: false,
        error: { _tag: "ContactInactive", status: "pending_approval" },
      });
      expect(
        must(await runtime.runListContacts(owner, {})).contacts,
      ).toMatchObject([{ id: id.contactId, status: "pending_approval" }]);
      expect(
        must(await runtime.runApproveContact(owner, id)).contact.status,
      ).toBe("active");
      const actor = must(await authenticate(credential.rawToken));
      const expiresAt = redeemed.credentialExpiresAt.toISOString();
      expect(
        must(await runtime.runGetSelfProfile(actor, {})).credentialExpiresAt,
      ).toBe(expiresAt);
      expect(must(await runtime.runGetContactSelf(actor, {}))).toMatchObject({
        credentialExpiresAt: expiresAt,
        webhook: null,
      });
      expect(await runtime.runListContacts(actor, {})).toMatchObject({
        ok: false,
        error: { _tag: "Forbidden" },
      });
      expect(await runtime.runGetContactSelf(owner, {})).toMatchObject({
        ok: false,
        error: { _tag: "Forbidden" },
      });
      const domain = "acme-agent.dev";
      const claim = must(await runtime.runSetContactDomain(actor, { domain }));
      documents.set(domain, {
        kind: "document",
        body: {
          nechAgent: 1,
          contacts: [{ ...id, domain, challenge: claim.domainChallenge }],
        },
      });
      expect(must(await runtime.runVerifyContactDomain(owner, id))).toEqual({
        domainStatus: "verified",
      });
      expect(
        must(await runtime.runGetContactSelf(actor, {})).domainStatus,
      ).toBe("verified");
      expect(
        must(await runtime.runSetContactDomain(actor, { domain: null })),
      ).toMatchObject({
        domain: null,
        domainChallenge: null,
        domainStatus: "unverified",
      });
      const url = "https://hooks.acme-agent.dev/events";
      const hook = must(await runtime.runSetContactWebhook(actor, { url }));
      expect(hook.signingSecret).toMatch(/^whsec_/);
      expect(must(await runtime.runGetContactSelf(actor, {})).webhook).toEqual({
        ...hook.webhook,
        status: "active",
      });
      const connectionId = hook.webhook.connectionId;
      expect(
        must(await runtime.runListConnections(owner, {})).connections,
      ).toMatchObject([
        {
          ...id,
          connectionId,
          payloadMode: "pointer",
          participantKind: "external_contact",
          activeOutboundSecretCount: 1,
        },
      ]);
      expect(
        await runtime.runUpdateConnection(owner, {
          connectionId,
          destinationUrl: null,
        }),
      ).toMatchObject({
        ok: false,
        error: { _tag: "ContactWebhookManagedByContact" },
      });
      expect(must(await runtime.runDeleteContactWebhook(actor, {}))).toEqual({
        webhook: null,
      });
      expect(
        must(await runtime.runGetContactSelf(actor, {})).webhook,
      ).toBeNull();
      expect(
        must(await runtime.runBlockContact(owner, id)).contact.status,
      ).toBe("blocked");
      expect(await authenticate(credential.rawToken)).toEqual({
        ok: false,
        error: { _tag: "ContactInactive", status: "blocked" },
      });
      expect(
        must(await runtime.runUnblockContact(owner, id)).contact.status,
      ).toBe("active");
      const rotated = must(await runtime.runRotateContactCredential(owner, id));
      const unavailable = {
        ok: false,
        error: { _tag: "Unauthenticated", reason: "credential not found" },
      } as const;
      expect(await authenticate(credential.rawToken)).toEqual(unavailable);
      expect(
        must(
          await authenticate(rotated.credential.token),
        ).credentialExpiresAt?.toISOString() ?? null,
      ).toBe(rotated.credential.expiresAt);
      expect(
        must(await runtime.runRevokeContact(owner, id)).contact.status,
      ).toBe("revoked");
      expect(await authenticate(rotated.credential.token)).toEqual(unavailable);
    } finally {
      await runtime.dispose();
    }
  }));

test("B17 keeps a failed post charge and rejects each of the eight contact posts until capacity returns", () =>
  fixture(async (f) => {
    const { principal: actor } = await f.joinContact();
    const store = createPgCredentialLookupStore(f.db);
    let now = new Date();
    const runtime = createProcessRuntime(
      createRlsProcessLayer(f.db, { now: () => now }),
    );
    try {
      const conversationId = f.conv;
      const idempotencyKey = randomUUID();
      const message = {
        conversationId,
        idempotencyKey,
        blocks: [{ type: "text", text: "Contact post" }],
      };
      for (let i = 0; i < 29; i++) {
        expect(
          must(
            await store.consumeContactBudget(
              f.ws,
              actor.contactId,
              "message",
              now,
            ),
          ),
        ).toEqual({ _tag: "Allowed" });
      }
      expect(
        await runtime.runPostMessage(actor, {
          ...message,
          conversationId: await f.channel(),
        }),
      ).toMatchObject({
        ok: false,
        error: { _tag: "Forbidden" },
      });
      const knowledgeRequestId = randomUUID();
      const recipientParticipantId = f.owner;
      const ask = {
        conversationId,
        recipientParticipantId,
        idempotencyKey,
        question: "How long?",
        purpose: "Estimate",
      };
      const results = [
        await runtime.runPostMessage(actor, message),
        await runtime.runCreateRequest(actor, {
          conversationId,
          assigneeParticipantId: f.owner,
          idempotencyKey,
          title: "Review",
          body: "Review data",
        }),
        await runtime.runAcceptRequest(actor, {
          requestId: randomUUID(),
          idempotencyKey,
        }),
        await runtime.runCreateHandoff(actor, {
          conversationId,
          recipientParticipantId,
          idempotencyKey,
          title: "Report",
          objective: "Validate",
          summary: "Report ready",
          expectedResult: "Review",
        }),
        await runtime.runAcceptHandoff(actor, {
          handoffId: randomUUID(),
          idempotencyKey,
        }),
        await runtime.runAskKnowledge(actor, ask),
        await runtime.runAnswerKnowledge(actor, {
          knowledgeRequestId,
          outcome: "unknown",
          idempotencyKey,
        }),
        await runtime.runCancelKnowledgeRequest(actor, { knowledgeRequestId }),
      ];
      for (const result of results) {
        expect(result).toMatchObject({
          ok: false,
          error: { _tag: "RateLimited", retryAfterMs: 2000 },
        });
      }
      now = new Date(now.getTime() + 2000);
      const asked = must(await runtime.runAskKnowledge(actor, ask));
      expect(
        must(await runtime.runListKnowledgeRequests(actor, {})),
      ).toMatchObject({ requests: [asked.request] });
    } finally {
      await runtime.dispose();
    }
  }));

test("[control:ce-tx-atomic-rollback] runUpdateConnection rolls back destination and payload mode atomically when provider edit hits inbound secret conflict", () =>
  fixture(async (f) => {
    const secretCipher = createSecretCipher(
      must(
        parseSecretKeyRing({
          NECH_SECRET_KEYS: "ce:" + randomBytes(32).toString("base64"),
          NECH_SECRET_ACTIVE_KEY_ID: "ce",
        }),
      ),
    );
    const runtime = createProcessRuntime(
      createRlsProcessLayer(f.db, {
        secretCipher,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      }),
      { publicApiOrigin: "https://api.nech.ai" },
    );
    try {
      const created = must(
        await runtime.runCreateConnection(f.human, {
          displayName: "Atomic Rollback Bot",
          participantKind: "agent",
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://initial.acme-agent.dev/hook",
        }),
      );
      must(
        await runtime.runSetSigningSecret(f.human, {
          connectionId: created.connectionId,
          purpose: "inbound_verify",
          secret: "atomic-rollback-secret-16-chars",
          overlapSeconds: 0,
        }),
      );

      const conflict = await runtime.runUpdateConnection(f.human, {
        connectionId: created.connectionId,
        destinationUrl: "https://rolled-back.acme-agent.dev/hook",
        deliveryPayloadMode: "pointer",
        provider: "chatgpt",
      });
      expect(conflict).toMatchObject({
        ok: false,
        error: {
          _tag: "Conflict",
          reason: "provider_locked_by_inbound_secret",
        },
      });

      const afterConflict = must(await runtime.runListConnections(f.human, {}));
      const stored = afterConflict.connections.find(
        (c) => c.connectionId === created.connectionId,
      );
      expect(stored?.destinationUrl).toBe(
        "https://initial.acme-agent.dev/hook",
      );
      expect(stored?.payloadMode).toBe("full");
      expect(stored?.provider).toBe("custom");

      const updated = must(
        await runtime.runUpdateConnection(f.human, {
          connectionId: created.connectionId,
          destinationUrl: "https://committed.acme-agent.dev/hook",
          deliveryPayloadMode: "pointer",
          provider: "cocode",
        }),
      );
      expect(updated.provider).toBe("cocode");
      expect(updated.destinationUrl).toBe(
        "https://committed.acme-agent.dev/hook",
      );
    } finally {
      await runtime.dispose();
    }
  }));
