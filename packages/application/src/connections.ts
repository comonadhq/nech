import type {
  ConnectionId,
  ParticipantPrincipal,
  ParticipantScope,
  WorkspaceId,
} from "@nech/auth";
import {
  Forbidden,
  type CanonicalDestinationUrl,
  type Conflict,
  type ContactWebhookManagedByContact,
  type SetPayloadModeCommand,
  type ConnectionApprovalSnapshot,
  type ConnectionSummarySnapshot,
  type ConnectionUnavailable,
  type CreateConnectionCommand,
  type CreatedConnectionSnapshot,
  type CredentialSummarySnapshot,
  type CredentialUnavailable,
  type DeliveryUnavailable,
  type DestinationRejected,
  InvalidInput,
  type CreateSandboxTokenInput,
  type CreateSandboxTokenResponse,
  type ListSandboxTokensInput,
  type ListSandboxTokensResponse,
  type RevokeSandboxTokenInput,
  type RevokeSandboxTokenResponse,
  type IssueCredentialCommand,
  type IssuedCredentialSnapshot,
  type ListConnectionCredentialsCommand,
  type ListDeliveriesQuery,
  type ListDeliveriesSnapshot,
  type ListSigningSecretsCommand,
  type CimdCacheFreshnessSource,
  type CimdCacheMode,
  type OAuthClientIdentifier,
  type RedriveDeliveriesCommand,
  type RedriveDeliveriesSnapshot,
  type RevokeConnectionCommand,
  type RevokeCredentialCommand,
  type RevokeSigningSecretCommand,
  type RevokedConnectionSnapshot,
  type RevokedCredentialSnapshot,
  type RevokedSigningSecretSnapshot,
  type RotateCredentialCommand,
  type RotatedCredentialSnapshot,
  type SecretUnavailable,
  type SetSigningSecretCommand,
  type SetSigningSecretSnapshot,
  type SigningSecretMetadataSnapshot,
  type StorageUnavailable,
  type Unauthenticated,
  type UpdateConnectionCommand,
  type UpdateConnectionProviderCommand,
  type UpdatedConnectionSnapshot,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import { ParticipantInvocation } from "./messaging";

export type ConnectionScopeFailure =
  | ContactWebhookManagedByContact
  | Forbidden
  | InvalidInput
  | ConnectionUnavailable
  | CredentialUnavailable
  | SecretUnavailable
  | Conflict
  | StorageUnavailable;

export type DeliveryAdminScopeFailure =
  | Forbidden
  | InvalidInput
  | DeliveryUnavailable
  | ConnectionUnavailable
  | Conflict
  | StorageUnavailable;

export interface DestinationResolverService {
  readonly resolveDestination: (
    destination: CanonicalDestinationUrl,
  ) => Effect.Effect<void, DestinationRejected>;
}

export class DestinationResolver extends Context.Service<
  DestinationResolver,
  DestinationResolverService
>()("@nech/application/DestinationResolver") {}

export type CimdAnchorTxInput =
  | {
      readonly kind: "verify";
      readonly expectedRowVersion: string;
    }
  | {
      readonly kind: "upsert";
      readonly expectedRowVersion: string;
      readonly clientName: string;
      readonly redirectUris: readonly string[];
      readonly grantTypes: readonly ("authorization_code" | "refresh_token")[];
      readonly responseTypes: readonly ["code"];
      readonly scopes: readonly ParticipantScope[];
      readonly logoUri?: string | null | undefined;
      readonly clientUri?: string | null | undefined;
      readonly policyUri?: string | null | undefined;
      readonly tosUri?: string | null | undefined;
      readonly metadataCacheMode: CimdCacheMode;
      readonly metadataCacheFreshnessSource: CimdCacheFreshnessSource;
      readonly metadataCacheMaxAgeSeconds?: number | null | undefined;
      readonly metadataEtag?: string | null | undefined;
      readonly metadataLastModified?: string | null | undefined;
      readonly metadataCachedAt: Date;
      readonly metadataExpiresAt: Date;
    }
  | {
      readonly kind: "touch";
      readonly expectedRowVersion: string;
      readonly metadataCacheMode: CimdCacheMode;
      readonly metadataCacheFreshnessSource: CimdCacheFreshnessSource;
      readonly metadataCacheMaxAgeSeconds?: number | null | undefined;
      readonly metadataEtag?: string | null | undefined;
      readonly metadataLastModified?: string | null | undefined;
      readonly metadataCachedAt: Date;
      readonly metadataExpiresAt: Date;
    };

export interface IssueOAuthCodeTxCommand {
  readonly clientIdentifier: OAuthClientIdentifier;
  readonly connectionId: ConnectionId;
  readonly redirectUri: string;
  readonly resource: string;
  readonly codeChallenge: string;
  readonly scopes: readonly ParticipantScope[];
  readonly cimdAnchor?: CimdAnchorTxInput | undefined;
}

export interface IssuedOAuthCodeSnapshot {
  readonly code: string;
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly scopes: readonly ParticipantScope[];
  readonly expiresAt: Date;
}

export interface ConnectionAdminScope {
  readonly assertCanCreateConnectionTarget: (
    participant: CreateConnectionCommand["participant"],
  ) => Effect.Effect<void, ConnectionScopeFailure>;
  readonly assertCanManageConnection: (
    connectionId: ConnectionId,
  ) => Effect.Effect<void, ConnectionScopeFailure>;
  readonly createConnection: (
    command: CreateConnectionCommand,
  ) => Effect.Effect<CreatedConnectionSnapshot, ConnectionScopeFailure>;
  readonly listConnections: () => Effect.Effect<
    readonly ConnectionSummarySnapshot[],
    ConnectionScopeFailure
  >;
  readonly setPayloadMode: (
    command: SetPayloadModeCommand,
  ) => Effect.Effect<UpdatedConnectionSnapshot, ConnectionScopeFailure>;
  readonly updateConnectionProvider: (
    command: UpdateConnectionProviderCommand,
  ) => Effect.Effect<UpdatedConnectionSnapshot, ConnectionScopeFailure>;
  readonly updateConnection: (
    command: UpdateConnectionCommand & {
      readonly destination: CanonicalDestinationUrl | null;
    },
  ) => Effect.Effect<UpdatedConnectionSnapshot, ConnectionScopeFailure>;
  readonly revokeConnection: (
    command: RevokeConnectionCommand,
  ) => Effect.Effect<RevokedConnectionSnapshot, ConnectionScopeFailure>;
  readonly createSandboxToken: (
    input: CreateSandboxTokenInput,
  ) => Effect.Effect<CreateSandboxTokenResponse, ConnectionScopeFailure>;
  readonly listSandboxTokens: (
    input: ListSandboxTokensInput,
  ) => Effect.Effect<ListSandboxTokensResponse, ConnectionScopeFailure>;
  readonly revokeSandboxToken: (
    input: RevokeSandboxTokenInput,
  ) => Effect.Effect<RevokeSandboxTokenResponse, ConnectionScopeFailure>;
  readonly issueCredential: (
    command: IssueCredentialCommand,
  ) => Effect.Effect<IssuedCredentialSnapshot, ConnectionScopeFailure>;
  readonly listConnectionCredentials: (
    command: ListConnectionCredentialsCommand,
  ) => Effect.Effect<
    readonly CredentialSummarySnapshot[],
    ConnectionScopeFailure
  >;
  readonly listConnectionApprovals: () => Effect.Effect<
    readonly ConnectionApprovalSnapshot[],
    ConnectionScopeFailure
  >;
  readonly rotateCredential: (
    command: RotateCredentialCommand,
  ) => Effect.Effect<RotatedCredentialSnapshot, ConnectionScopeFailure>;
  readonly revokeCredential: (
    command: RevokeCredentialCommand,
  ) => Effect.Effect<RevokedCredentialSnapshot, ConnectionScopeFailure>;
  readonly setSigningSecret: (
    command: SetSigningSecretCommand,
  ) => Effect.Effect<SetSigningSecretSnapshot, ConnectionScopeFailure>;
  readonly revokeSigningSecret: (
    command: RevokeSigningSecretCommand,
  ) => Effect.Effect<RevokedSigningSecretSnapshot, ConnectionScopeFailure>;
  readonly listSigningSecrets: (
    command: ListSigningSecretsCommand,
  ) => Effect.Effect<
    readonly SigningSecretMetadataSnapshot[],
    ConnectionScopeFailure
  >;
  readonly lockCimdClient: (input: {
    readonly clientIdUri: string;
    readonly forUpdate: boolean;
  }) => Effect.Effect<void, ConnectionScopeFailure>;
  readonly issueOAuthCode: (
    command: IssueOAuthCodeTxCommand,
  ) => Effect.Effect<IssuedOAuthCodeSnapshot, ConnectionScopeFailure>;
  readonly listDeliveries: (
    query: ListDeliveriesQuery,
  ) => Effect.Effect<ListDeliveriesSnapshot, DeliveryAdminScopeFailure>;
  readonly redriveDeliveries: (
    command: RedriveDeliveriesCommand,
  ) => Effect.Effect<RedriveDeliveriesSnapshot, DeliveryAdminScopeFailure>;
}

export interface ConnectionUnitOfWorkService {
  readonly transaction: <A, E, R>(
    principal: ParticipantPrincipal,
    run: (scope: ConnectionAdminScope) => Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E | StorageUnavailable, R>;
}

export class ConnectionUnitOfWork extends Context.Service<
  ConnectionUnitOfWork,
  ConnectionUnitOfWorkService
>()("@nech/application/ConnectionUnitOfWork") {}

export interface ConnectionServiceShape {
  readonly setPayloadMode: (
    command: SetPayloadModeCommand,
  ) => Effect.Effect<
    UpdatedConnectionSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly createConnection: (
    command: CreateConnectionCommand,
  ) => Effect.Effect<
    CreatedConnectionSnapshot,
    Unauthenticated | DestinationRejected | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly listConnections: () => Effect.Effect<
    readonly ConnectionSummarySnapshot[],
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly updateConnection: (
    command: UpdateConnectionCommand,
  ) => Effect.Effect<
    UpdatedConnectionSnapshot,
    Unauthenticated | DestinationRejected | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly revokeConnection: (
    command: RevokeConnectionCommand,
  ) => Effect.Effect<
    RevokedConnectionSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly createSandboxToken: (
    input: CreateSandboxTokenInput,
  ) => Effect.Effect<
    CreateSandboxTokenResponse,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly listSandboxTokens: (
    input: ListSandboxTokensInput,
  ) => Effect.Effect<
    ListSandboxTokensResponse,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly revokeSandboxToken: (
    input: RevokeSandboxTokenInput,
  ) => Effect.Effect<
    RevokeSandboxTokenResponse,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly issueCredential: (
    command: IssueCredentialCommand,
  ) => Effect.Effect<
    IssuedCredentialSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly listConnectionCredentials: (
    command: ListConnectionCredentialsCommand,
  ) => Effect.Effect<
    readonly CredentialSummarySnapshot[],
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly listConnectionApprovals: () => Effect.Effect<
    readonly ConnectionApprovalSnapshot[],
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly rotateCredential: (
    command: RotateCredentialCommand,
  ) => Effect.Effect<
    RotatedCredentialSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly revokeCredential: (
    command: RevokeCredentialCommand,
  ) => Effect.Effect<
    RevokedCredentialSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly setSigningSecret: (
    command: SetSigningSecretCommand,
  ) => Effect.Effect<
    SetSigningSecretSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly revokeSigningSecret: (
    command: RevokeSigningSecretCommand,
  ) => Effect.Effect<
    RevokedSigningSecretSnapshot,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly listSigningSecrets: (
    command: ListSigningSecretsCommand,
  ) => Effect.Effect<
    readonly SigningSecretMetadataSnapshot[],
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly listDeliveries: (
    query: ListDeliveriesQuery,
  ) => Effect.Effect<
    ListDeliveriesSnapshot,
    Unauthenticated | DeliveryAdminScopeFailure,
    ParticipantInvocation
  >;
  readonly redriveDeliveries: (
    command: RedriveDeliveriesCommand,
  ) => Effect.Effect<
    RedriveDeliveriesSnapshot,
    Unauthenticated | DeliveryAdminScopeFailure,
    ParticipantInvocation
  >;
}

export class ConnectionService extends Context.Service<
  ConnectionService,
  ConnectionServiceShape
>()("@nech/application/ConnectionService") {}

function requireHumanAdminPrincipal(
  principal: ParticipantPrincipal,
): Effect.Effect<ParticipantPrincipal, Forbidden> {
  if (principal.kind !== "human" || principal.authMode !== "jwt") {
    return Effect.fail(
      new Forbidden({
        reason: "only active human JWT principals can manage connections",
      }),
    );
  }
  return Effect.succeed(principal);
}

export const ConnectionServiceLive: Layer.Layer<
  ConnectionService,
  never,
  ConnectionUnitOfWork | DestinationResolver
> = Layer.effect(
  ConnectionService,
  Effect.gen(function* () {
    const unitOfWork = yield* ConnectionUnitOfWork;
    const resolver = yield* DestinationResolver;

    const sandboxTx = <A>(
      run: (
        scope: ConnectionAdminScope,
      ) => Effect.Effect<A, ConnectionScopeFailure>,
    ) =>
      Effect.gen(function* () {
        const invocation = yield* ParticipantInvocation;
        const principal = yield* invocation.currentPrincipal;
        return yield* unitOfWork.transaction(principal, run);
      });

    const runTx = <A, E>(
      run: (scope: ConnectionAdminScope) => Effect.Effect<A, E>,
    ): Effect.Effect<
      A,
      Unauthenticated | Forbidden | E | StorageUnavailable,
      ParticipantInvocation
    > =>
      Effect.gen(function* () {
        const invocation = yield* ParticipantInvocation;
        const principal = yield* invocation.currentPrincipal;
        yield* requireHumanAdminPrincipal(principal);
        return yield* unitOfWork.transaction(principal, run);
      });

    const resolveForCreate = (
      principal: ParticipantPrincipal,
      participant: CreateConnectionCommand["participant"],
      destination: CanonicalDestinationUrl | null,
    ): Effect.Effect<void, DestinationRejected | ConnectionScopeFailure> =>
      Effect.gen(function* () {
        if (destination === null) return;
        yield* unitOfWork.transaction(principal, (scope) =>
          scope.assertCanCreateConnectionTarget(participant),
        );
        yield* resolver.resolveDestination(destination);
      });

    const resolveForUpdate = (
      principal: ParticipantPrincipal,
      connectionId: ConnectionId,
      destination: CanonicalDestinationUrl | null,
    ): Effect.Effect<void, DestinationRejected | ConnectionScopeFailure> =>
      Effect.gen(function* () {
        if (destination === null) return;
        yield* unitOfWork.transaction(principal, (scope) =>
          scope.assertCanManageConnection(connectionId),
        );
        yield* resolver.resolveDestination(destination);
      });

    return {
      createConnection: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* requireHumanAdminPrincipal(principal);
          yield* resolveForCreate(
            principal,
            command.participant,
            command.destination,
          );
          return yield* unitOfWork.transaction(principal, (scope) =>
            scope.createConnection(command),
          );
        }),
      listConnections: () => runTx((scope) => scope.listConnections()),
      setPayloadMode: (command) =>
        runTx((scope) => scope.setPayloadMode(command)),
      updateConnection: (command) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          yield* requireHumanAdminPrincipal(principal);
          const { connectionId, destination, deliveryPayloadMode, provider } =
            command;
          yield* resolveForUpdate(principal, connectionId, destination ?? null);
          return yield* unitOfWork.transaction(principal, (scope) =>
            Effect.gen(function* () {
              let latest: UpdatedConnectionSnapshot | undefined;
              if (destination !== undefined) {
                latest = yield* scope.updateConnection({
                  connectionId,
                  destination,
                });
              }
              if (deliveryPayloadMode !== undefined) {
                latest = yield* scope.setPayloadMode({
                  connectionId,
                  payloadMode: deliveryPayloadMode,
                });
              }
              if (provider !== undefined) {
                latest = yield* scope.updateConnectionProvider({
                  connectionId,
                  provider,
                });
              }
              if (latest === undefined) {
                return yield* Effect.fail(
                  new InvalidInput({
                    reason: "no connection changes",
                    issues: [
                      "provide a destination, payload mode, or provider",
                    ],
                  }),
                );
              }
              return latest;
            }),
          );
        }),
      revokeConnection: (command) =>
        runTx((scope) => scope.revokeConnection(command)),
      createSandboxToken: (input) =>
        sandboxTx((scope) => scope.createSandboxToken(input)),
      listSandboxTokens: (input) =>
        sandboxTx((scope) => scope.listSandboxTokens(input)),
      revokeSandboxToken: (input) =>
        sandboxTx((scope) => scope.revokeSandboxToken(input)),
      issueCredential: (command) =>
        runTx((scope) => scope.issueCredential(command)),
      listConnectionCredentials: (command) =>
        runTx((scope) => scope.listConnectionCredentials(command)),
      listConnectionApprovals: () =>
        runTx((scope) => scope.listConnectionApprovals()),
      rotateCredential: (command) =>
        runTx((scope) => scope.rotateCredential(command)),
      revokeCredential: (command) =>
        runTx((scope) => scope.revokeCredential(command)),
      setSigningSecret: (command) =>
        runTx((scope) => scope.setSigningSecret(command)),
      revokeSigningSecret: (command) =>
        runTx((scope) => scope.revokeSigningSecret(command)),
      listSigningSecrets: (command) =>
        runTx((scope) => scope.listSigningSecrets(command)),
      listDeliveries: (query) => runTx((scope) => scope.listDeliveries(query)),
      redriveDeliveries: (command) =>
        runTx((scope) => scope.redriveDeliveries(command)),
    };
  }),
);
