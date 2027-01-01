import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConnectionId,
  parseOAuthClientId,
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
  CimdMetadataPort,
  ConnectionService,
  ConnectionServiceLive,
  ConnectionUnitOfWork,
  DestinationResolver,
  OAuthService,
  OAuthServiceLive,
  OAuthStore,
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
    updateConnectionProvider: overrides.updateConnectionProvider ?? unexpected,
    updateConnection: overrides.updateConnection ?? unexpected,
    revokeConnection: unexpected,
    createSandboxToken: unexpected,
    listSandboxTokens: unexpected,
    revokeSandboxToken: unexpected,
    issueCredential: unexpected,
    listConnectionCredentials: unexpected,
    listConnectionApprovals: unexpected,
    rotateCredential: unexpected,
    revokeCredential: unexpected,
    setSigningSecret: unexpected,
    revokeSigningSecret: unexpected,
    listSigningSecrets: unexpected,
    lockCimdClient: overrides.lockCimdClient ?? unexpected,
    issueOAuthCode: overrides.issueOAuthCode ?? unexpected,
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

  test("regression (R2-3/S4): approveAuthorization acquires CIMD lock before createConnection for create and existing-participant targets", async () => {
    const principal = await makeVerifiedHumanPrincipal();
    const connId = parseConnectionId(randomUUID());
    const participantId = parseParticipantId(randomUUID());
    if (!connId.ok || !participantId.ok) throw new Error("invalid fixture ids");
    const cimdUri = "https://lock-order.acme.dev/oauth/client.json";
    const redirectUri = "https://lock-order.acme.dev/callback";
    const now = new Date("2026-12-20T22:00:00.000Z");

    for (const target of [
      {
        mode: "create" as const,
        displayName: "Lock Order Agent",
        participantKind: "agent" as const,
        provider: "custom",
      },
      {
        mode: "existing-participant" as const,
        participantId: participantId.value,
        provider: "custom",
      },
    ]) {
      const events: string[] = [];
      const scope = makeStubScope({
        lockCimdClient: (input) =>
          Effect.sync(() => {
            events.push(`lockCimdClient:${input.forUpdate}`);
          }),
        createConnection: () =>
          Effect.sync(() => {
            events.push("createConnection");
            return {
              workspaceId: principal.workspaceId,
              connectionId: connId.value,
              participantId: participantId.value,
              participantDisplayName: "Lock Order Agent",
              participantKind: "agent",
              ownerParticipantId: principal.participantId,
              contactId: null,
              transport: "mcp",
              provider: "custom",
              status: "active",
              destinationUrl: null,
              payloadMode: "full",
              createdAt: now,
            };
          }),
        issueOAuthCode: () =>
          Effect.sync(() => {
            events.push("issueOAuthCode");
            return {
              code: "nech_oc_lock_order",
              workspaceId: principal.workspaceId,
              connectionId: connId.value,
              scopes: ["messages:read"] as const,
              expiresAt: new Date(now.getTime() + 60_000),
            };
          }),
      });

      const unexpectedStore = () =>
        Effect.die(new Error("unexpected OAuthStore call"));
      const layer = Layer.mergeAll(
        Layer.provide(
          OAuthServiceLive,
          Layer.mergeAll(
            Layer.succeed(OAuthStore, {
              registerClient: unexpectedStore,
              lookupClient: unexpectedStore,
              lookupClientByUri: () => Effect.succeed(undefined),
              upsertCimdClient: unexpectedStore,
              touchCimdClientCache: unexpectedStore,
              exchangeCode: unexpectedStore,
              refreshToken: unexpectedStore,
              revokeToken: unexpectedStore,
            }),
            Layer.succeed(ConnectionUnitOfWork, {
              transaction: (_principal, run) => run(scope),
            }),
            Layer.succeed(CimdMetadataPort, {
              now: () => now,
              fetchDocument: () =>
                Effect.succeed({
                  kind: "document" as const,
                  headers: { "cache-control": "no-store" },
                  document: {
                    client_id: cimdUri,
                    client_name: "Lock Order Client",
                    redirect_uris: [redirectUri],
                    token_endpoint_auth_method: "none",
                    scope: "messages:read",
                  },
                }),
            }),
          ),
        ),
        Layer.succeed(ParticipantInvocation, {
          currentPrincipal: Effect.succeed(principal),
        }),
      );

      await Effect.runPromise(
        Effect.flatMap(OAuthService, (svc) =>
          svc.approveAuthorization(
            {
              clientIdentifier: {
                kind: "cimd",
                clientIdUri: cimdUri,
                hostname: "lock-order.acme.dev",
              },
              redirectUri,
              resource: "https://api.nech.ai/mcp",
              codeChallenge: "a".repeat(43),
              scopes: ["messages:read"],
              state: undefined,
              target,
            },
            "https://api.nech.ai/mcp",
          ),
        ).pipe(Effect.provide(layer)),
      );

      expect(events).toEqual([
        "lockCimdClient:true",
        "createConnection",
        "issueOAuthCode",
      ]);
    }
  });

  test("regression (PR58-P2): fresh-cache CIMD approval locks for share and passes verify row-version anchor into issueOAuthCode", async () => {
    const principal = await makeVerifiedHumanPrincipal();
    const connId = parseConnectionId("01950000-0000-7000-8000-000000000042");
    const oauthClientId = parseOAuthClientId(
      "01950000-0000-7000-8000-000000000043",
    );
    if (!connId.ok || !oauthClientId.ok) {
      throw new Error("fixture ids must parse");
    }
    const now = new Date("2026-12-20T12:00:00.000Z");
    const cimdUri = "https://fresh-verify.acme.dev/oauth/client.json";
    const redirectUri = "https://fresh-verify.acme.dev/callback";
    const rowVersion = "a".repeat(64);
    const events: string[] = [];
    let capturedAnchor: unknown = "not-called";

    const scope = makeStubScope({
      lockCimdClient: ({ forUpdate }) =>
        Effect.sync(() => {
          events.push(`lockCimdClient:${String(forUpdate)}`);
        }),
      issueOAuthCode: (cmd) =>
        Effect.sync(() => {
          events.push("issueOAuthCode");
          capturedAnchor = cmd.cimdAnchor;
          return {
            code: "nech_oc_fresh_verify",
            workspaceId: principal.workspaceId,
            connectionId: connId.value,
            scopes: ["messages:read"] as const,
            expiresAt: new Date(now.getTime() + 60_000),
          };
        }),
    });

    const unexpectedStore = () =>
      Effect.die(new Error("unexpected OAuthStore call"));
    const layer = Layer.mergeAll(
      Layer.provide(
        OAuthServiceLive,
        Layer.mergeAll(
          Layer.succeed(OAuthStore, {
            registerClient: unexpectedStore,
            lookupClient: unexpectedStore,
            lookupClientByUri: () =>
              Effect.succeed({
                clientId: oauthClientId.value,
                clientIdUri: cimdUri,
                clientName: "Fresh Verify Client",
                redirectUris: [redirectUri],
                grantTypes: ["authorization_code"],
                responseTypes: ["code"],
                tokenEndpointAuthMethod: "none",
                scopes: ["messages:read"],
                createdAt: now,
                revokedAt: null,
                logoUri: null,
                clientUri: null,
                policyUri: null,
                tosUri: null,
                metadataCacheMode: "cacheable",
                metadataCacheFreshnessSource: "max_age",
                metadataCacheMaxAgeSeconds: 300,
                metadataEtag: '"v1"',
                metadataLastModified: null,
                metadataCachedAt: now,
                metadataExpiresAt: new Date(now.getTime() + 300_000),
                metadataRowVersion: rowVersion,
              }),
            upsertCimdClient: unexpectedStore,
            touchCimdClientCache: unexpectedStore,
            exchangeCode: unexpectedStore,
            refreshToken: unexpectedStore,
            revokeToken: unexpectedStore,
          }),
          Layer.succeed(ConnectionUnitOfWork, {
            transaction: (_principal, run) => run(scope),
          }),
          Layer.succeed(CimdMetadataPort, {
            now: () => now,
            fetchDocument: () =>
              Effect.die(new Error("fresh cache must not fetch")),
          }),
        ),
      ),
      Layer.succeed(ParticipantInvocation, {
        currentPrincipal: Effect.succeed(principal),
      }),
    );

    await Effect.runPromise(
      Effect.flatMap(OAuthService, (svc) =>
        svc.approveAuthorization(
          {
            clientIdentifier: {
              kind: "cimd",
              clientIdUri: cimdUri,
              hostname: "fresh-verify.acme.dev",
            },
            redirectUri,
            resource: "https://api.nech.ai/mcp",
            codeChallenge: "a".repeat(43),
            scopes: ["messages:read"],
            state: undefined,
            target: { mode: "existing", connectionId: connId.value },
          },
          "https://api.nech.ai/mcp",
        ),
      ).pipe(Effect.provide(layer)),
    );

    expect(events).toEqual(["lockCimdClient:false", "issueOAuthCode"]);
    expect(capturedAnchor).toEqual({
      kind: "verify",
      expectedRowVersion: rowVersion,
    });
  });

  test("regression (R9): validateAuthorize counts fetch response delay when computing CIMD freshness", async () => {
    const oauthClientId = parseOAuthClientId(
      "22222222-2222-4222-8222-222222222223",
    );
    if (!oauthClientId.ok) {
      throw new Error("fixture id must parse");
    }
    let clockMs = Date.UTC(2026, 11, 20, 12, 0, 0);
    const cimdUri = "https://delay-check.acme.dev/oauth/client.json";
    const redirectUri = "https://delay-check.acme.dev/callback";
    let capturedCacheMode: string | undefined;

    const unexpectedStore = () =>
      Effect.die(new Error("unexpected OAuthStore call"));
    const layer = Layer.provide(
      OAuthServiceLive,
      Layer.mergeAll(
        Layer.succeed(OAuthStore, {
          registerClient: unexpectedStore,
          lookupClient: unexpectedStore,
          lookupClientByUri: () => Effect.succeed(undefined),
          upsertCimdClient: (input) => {
            capturedCacheMode = input.metadataCacheMode;
            return Effect.succeed({
              _tag: "Upserted" as const,
              client: {
                clientId: oauthClientId.value,
                clientIdUri: cimdUri,
                clientName: input.clientName,
                redirectUris: input.redirectUris,
                grantTypes: input.grantTypes,
                responseTypes: input.responseTypes,
                tokenEndpointAuthMethod: "none" as const,
                scopes: input.scopes,
                createdAt: new Date(clockMs),
                revokedAt: null,
                logoUri: input.logoUri ?? null,
                clientUri: input.clientUri ?? null,
                policyUri: input.policyUri ?? null,
                tosUri: input.tosUri ?? null,
                metadataCacheMode: input.metadataCacheMode,
                metadataCacheFreshnessSource:
                  input.metadataCacheFreshnessSource,
                metadataCacheMaxAgeSeconds:
                  input.metadataCacheMaxAgeSeconds ?? null,
                metadataEtag: input.metadataEtag ?? null,
                metadataLastModified: input.metadataLastModified ?? null,
                metadataCachedAt: input.metadataCachedAt,
                metadataExpiresAt: input.metadataExpiresAt,
                metadataRowVersion: "b".repeat(64),
              },
            });
          },
          touchCimdClientCache: unexpectedStore,
          exchangeCode: unexpectedStore,
          refreshToken: unexpectedStore,
          revokeToken: unexpectedStore,
        }),
        Layer.succeed(ConnectionUnitOfWork, {
          transaction: () => Effect.die(new Error("unexpected UoW call")),
        }),
        Layer.succeed(CimdMetadataPort, {
          now: () => new Date(clockMs),
          fetchDocument: () =>
            Effect.sync(() => {
              const requestMs = clockMs;
              clockMs += 2000;
              return {
                kind: "document" as const,
                headers: {
                  date: new Date(requestMs).toUTCString(),
                  expires: new Date(requestMs + 10_000).toUTCString(),
                  age: "9",
                },
                document: {
                  client_id: cimdUri,
                  client_name: "Delay Check Client",
                  redirect_uris: [redirectUri],
                  grant_types: ["authorization_code"],
                  response_types: ["code"],
                  token_endpoint_auth_method: "none",
                  scope: "messages:read",
                },
              };
            }),
        }),
      ),
    );

    const result = await Effect.runPromise(
      Effect.flatMap(OAuthService, (svc) =>
        svc.validateAuthorize({
          clientIdentifier: {
            kind: "cimd",
            clientIdUri: cimdUri,
            hostname: "delay-check.acme.dev",
          },
          redirectUri,
          responseType: "code",
          codeChallenge: "a".repeat(43),
          codeChallengeMethod: "S256",
          scope: "messages:read",
          resource: "https://api.nech.ai/mcp",
          state: undefined,
          canonicalResource: "https://api.nech.ai/mcp",
        }),
      ).pipe(Effect.provide(layer)),
    );

    expect(result.valid).toBe(true);
    expect(capturedCacheMode).toBe("revalidate");
  });
});
