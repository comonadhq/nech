import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConnectionId,
  parseParticipantId,
  parseUserId,
  parseWorkspaceId,
  type CredentialLookupStore,
  type HumanJwtVerifier,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  Forbidden,
  parseCreateConnectionCommand,
  parseUpdateConnectionCommand,
  type CreatedConnectionSnapshot,
  type UpdatedConnectionSnapshot,
} from "@nech/domain";
import { Cause, Effect, Exit, Layer } from "effect";
import {
  ConnectionService,
  ConnectionServiceLive,
  ConnectionUnitOfWork,
  DestinationResolver,
  ParticipantInvocation,
  type ConnectionAdminScope,
} from "../src";

async function makeVerifiedHumanPrincipal(): Promise<ParticipantPrincipal> {
  const wsId = parseWorkspaceId(randomUUID());
  const partId = parseParticipantId(randomUUID());
  const userId = parseUserId(randomUUID());
  if (!wsId.ok || !partId.ok || !userId.ok)
    throw new Error("invalid fixture ids");
  const verifier: HumanJwtVerifier = {
    async verify() {
      return {
        ok: true,
        value: {
          userId: userId.value,
          expiresAt: new Date(Date.now() + 60_000),
        },
      };
    },
  };
  const lookup: CredentialLookupStore = {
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
          workspaceId: wsId.value,
          participantId: partId.value,
          userId: userId.value,
          role: "member",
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
  };
  const auth = await authenticateHumanJwt(
    verifier,
    lookup,
    "fixture-jwt",
    wsId.value,
  );
  if (!auth.ok) throw new Error(auth.error.reason);
  return auth.value;
}

function makeStubScope(
  overrides: Partial<ConnectionAdminScope>,
): ConnectionAdminScope {
  const unexpected = () =>
    Effect.die(new Error("unexpected ConnectionAdminScope call"));
  return {
    assertCanCreateConnectionTarget:
      overrides.assertCanCreateConnectionTarget ?? unexpected,
    assertCanManageConnection:
      overrides.assertCanManageConnection ?? unexpected,
    createConnection: overrides.createConnection ?? unexpected,
    listConnections: unexpected,
    setPayloadMode: unexpected,
    updateConnection: overrides.updateConnection ?? unexpected,
    revokeConnection: unexpected,
    issueCredential: unexpected,
    listConnectionCredentials: unexpected,
    rotateCredential: unexpected,
    revokeCredential: unexpected,
    setSigningSecret: unexpected,
    revokeSigningSecret: unexpected,
    listSigningSecrets: unexpected,
    issueOAuthCode: unexpected,
    listDeliveries: unexpected,
    redriveDeliveries: unexpected,
  };
}

describe("B02 ConnectionService pre-DNS authorization guards", () => {
  test("[control:b02-pre-dns-create] blocks DestinationResolver when assertCanCreateConnectionTarget rejects a member target", async () => {
    const principal = await makeVerifiedHumanPrincipal();
    let dnsCalls = 0;

    const command = await Effect.runPromise(
      parseCreateConnectionCommand({
        displayName: "Blocked Service",
        participantKind: "service",
        transport: "webhook",
        provider: "custom",
        destinationUrl: "https://hooks.acme-agent.dev/probe",
      }),
    );

    const scope = makeStubScope({
      assertCanCreateConnectionTarget: () =>
        Effect.fail(
          new Forbidden({
            reason:
              "workspace admin authority required to create service connections",
          }),
        ),
    });

    const layer = Layer.mergeAll(
      Layer.provide(
        ConnectionServiceLive,
        Layer.mergeAll(
          Layer.succeed(ConnectionUnitOfWork, {
            transaction: (_principal, run) => run(scope),
          }),
          Layer.succeed(DestinationResolver, {
            resolveDestination: () =>
              Effect.sync(() => {
                dnsCalls += 1;
              }),
          }),
        ),
      ),
      Layer.succeed(ParticipantInvocation, {
        currentPrincipal: Effect.succeed(principal),
      }),
    );

    const exit = await Effect.runPromiseExit(
      Effect.flatMap(ConnectionService, (svc) =>
        svc.createConnection(command),
      ).pipe(Effect.provide(layer)),
    );
    expect(Exit.isFailure(exit)).toBe(true);
    if (Exit.isFailure(exit)) {
      const failure = Cause.findErrorOption(exit.cause);
      expect(failure._tag).toBe("Some");
      if (failure._tag === "Some") {
        expect(failure.value._tag).toBe("Forbidden");
      }
    }
    expect(dnsCalls).toBe(0);
  });

  test("[control:b02-pre-dns-update] blocks DestinationResolver on foreign connection and allows DNS after owned check succeeds", async () => {
    const principal = await makeVerifiedHumanPrincipal();
    const connId = parseConnectionId(randomUUID());
    const partId = parseParticipantId(randomUUID());
    if (!connId.ok || !partId.ok) throw new Error("invalid ids");

    const updateCommand = await Effect.runPromise(
      parseUpdateConnectionCommand({
        connectionId: connId.value,
        destinationUrl: "https://hooks.acme-agent.dev/events",
      }),
    );

    let deniedDnsCalls = 0;
    const deniedScope = makeStubScope({
      assertCanManageConnection: () =>
        Effect.fail(new Forbidden({ reason: "not owner" })),
    });
    const deniedLayer = Layer.mergeAll(
      Layer.provide(
        ConnectionServiceLive,
        Layer.mergeAll(
          Layer.succeed(ConnectionUnitOfWork, {
            transaction: (_principal, run) => run(deniedScope),
          }),
          Layer.succeed(DestinationResolver, {
            resolveDestination: () =>
              Effect.sync(() => {
                deniedDnsCalls += 1;
              }),
          }),
        ),
      ),
      Layer.succeed(ParticipantInvocation, {
        currentPrincipal: Effect.succeed(principal),
      }),
    );

    const deniedExit = await Effect.runPromiseExit(
      Effect.flatMap(ConnectionService, (svc) =>
        svc.updateConnection(updateCommand),
      ).pipe(Effect.provide(deniedLayer)),
    );
    expect(Exit.isFailure(deniedExit)).toBe(true);
    expect(deniedDnsCalls).toBe(0);

    let allowedDnsCalls = 0;
    let createCalls = 0;
    const allowedSnapshot: UpdatedConnectionSnapshot = {
      connectionId: connId.value,
      destinationUrl: "https://hooks.acme-agent.dev/events",
      updatedAt: new Date(),
    };
    const createdSnapshot: CreatedConnectionSnapshot = {
      contactId: null,
      payloadMode: "full",
      connectionId: connId.value,
      workspaceId: principal.workspaceId,
      participantId: partId.value,
      participantDisplayName: "Member Bot",
      participantKind: "agent",
      ownerParticipantId: principal.participantId,
      transport: "webhook",
      provider: "custom",
      status: "active",
      destinationUrl: "https://hooks.acme-agent.dev/events",
      createdAt: new Date(),
      enrolledChannelIds: [],
    };
    const allowedScope = makeStubScope({
      assertCanCreateConnectionTarget: () => Effect.void,
      assertCanManageConnection: () => Effect.void,
      createConnection: () =>
        Effect.sync(() => {
          createCalls += 1;
          return createdSnapshot;
        }),
      updateConnection: () => Effect.succeed(allowedSnapshot),
    });
    const allowedLayer = Layer.mergeAll(
      Layer.provide(
        ConnectionServiceLive,
        Layer.mergeAll(
          Layer.succeed(ConnectionUnitOfWork, {
            transaction: (_principal, run) => run(allowedScope),
          }),
          Layer.succeed(DestinationResolver, {
            resolveDestination: () =>
              Effect.sync(() => {
                allowedDnsCalls += 1;
              }),
          }),
        ),
      ),
      Layer.succeed(ParticipantInvocation, {
        currentPrincipal: Effect.succeed(principal),
      }),
    );

    const updated = await Effect.runPromise(
      Effect.flatMap(ConnectionService, (svc) =>
        svc.updateConnection(updateCommand),
      ).pipe(Effect.provide(allowedLayer)),
    );
    expect(updated.destinationUrl).toBe("https://hooks.acme-agent.dev/events");
    expect(allowedDnsCalls).toBe(1);

    const createCommand = await Effect.runPromise(
      parseCreateConnectionCommand({
        displayName: "Member Bot",
        participantKind: "agent",
        transport: "webhook",
        provider: "custom",
        destinationUrl: "https://hooks.acme-agent.dev/events",
      }),
    );
    const created = await Effect.runPromise(
      Effect.flatMap(ConnectionService, (svc) =>
        svc.createConnection(createCommand),
      ).pipe(Effect.provide(allowedLayer)),
    );
    expect(created.connectionId).toBe(connId.value);
    expect(allowedDnsCalls).toBe(2);
    expect(createCalls).toBe(1);
  });
});
