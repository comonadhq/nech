import {
  PARTICIPANT_SCOPES,
  type ConnectionId,
  type CredentialId,
  type OAuthClientId,
  type OAuthFamilyId,
  type ParticipantId,
  type ParticipantScope,
  type WorkspaceId,
} from "@nech/auth";
import {
  validateClientMetadataUri,
  type ClientMetadataUriField,
} from "@nech/contracts";
import {
  canonicalizeOAuthResource,
  Forbidden,
  InvalidInput,
  isValidOAuthPkceChallenge,
  matchesRegisteredRedirectUri,
  OAUTH_MAX_REDIRECT_URIS,
  parseOAuthScopeString,
  validateOAuthRedirectUri,
  type ApproveOAuthCommand,
  type ApproveOAuthResponse,
  type StorageUnavailable,
  type Unauthenticated,
} from "@nech/domain";
import { Context, Effect, Layer } from "effect";
import {
  ConnectionUnitOfWork,
  type ConnectionScopeFailure,
} from "./connections";
import { ParticipantInvocation } from "./messaging";

export type OAuthGrantType = "authorization_code" | "refresh_token";
export type OAuthResponseType = "code";

export interface OAuthClientSnapshot {
  readonly clientId: OAuthClientId;
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes: readonly OAuthGrantType[];
  readonly responseTypes: readonly OAuthResponseType[];
  readonly tokenEndpointAuthMethod: "none";
  readonly scopes: readonly ParticipantScope[];
  readonly createdAt: Date;
  readonly revokedAt: Date | null;
  readonly logoUri: string | null;
  readonly clientUri: string | null;
  readonly policyUri: string | null;
  readonly tosUri: string | null;
}

export interface OAuthTokenFamilySnapshot {
  readonly workspaceId: WorkspaceId;
  readonly connectionId: ConnectionId;
  readonly participantId: ParticipantId;
  readonly credentialId: CredentialId;
  readonly familyId: OAuthFamilyId;
  readonly scopes: readonly ParticipantScope[];
  readonly accessToken: string;
  readonly refreshToken?: string | undefined;
  readonly tokenType: "Bearer";
  readonly expiresIn: number;
}

export type OAuthTokenExchangeOutcome =
  | { readonly _tag: "Issued"; readonly token: OAuthTokenFamilySnapshot }
  | { readonly _tag: "InvalidGrant"; readonly reason: string }
  | {
      readonly _tag: "CodeReplayed";
      readonly familyId: OAuthFamilyId | null;
      readonly reason: string;
    }
  | {
      readonly _tag: "RefreshReplayed";
      readonly familyId: OAuthFamilyId;
      readonly reason: string;
    }
  | { readonly _tag: "InvalidTarget"; readonly reason: string }
  | { readonly _tag: "InvalidScope"; readonly reason: string };

export type OAuthRegisterClientOutcome =
  | { readonly _tag: "Registered"; readonly client: OAuthClientSnapshot }
  | {
      readonly _tag: "Error";
      readonly error: "invalid_redirect_uri" | "invalid_client_metadata";
      readonly description: string;
    };

export interface OAuthAuthorizeValidationRequest {
  readonly clientId: OAuthClientId | null;
  readonly redirectUri: string | undefined;
  readonly responseType: string | undefined;
  readonly codeChallenge: string | undefined;
  readonly codeChallengeMethod: string | undefined;
  readonly scope: string | undefined;
  readonly resource: string | undefined;
  readonly state: string | undefined;
  readonly canonicalResource: string;
}

export type OAuthAuthorizeValidationOutcome =
  | {
      readonly valid: true;
      readonly clientId: OAuthClientId;
      readonly clientName: string;
      readonly redirectUri: string;
      readonly resource: string;
      readonly codeChallenge: string;
      readonly scopes: readonly ParticipantScope[];
      readonly state: string | undefined;
      readonly logoUri?: string | undefined;
      readonly clientUri?: string | undefined;
      readonly policyUri?: string | undefined;
      readonly tosUri?: string | undefined;
    }
  | {
      readonly valid: false;
      readonly redirectAllowed: false;
      readonly error:
        "invalid_request" | "invalid_client" | "invalid_redirect_uri";
      readonly errorDescription: string;
    }
  | {
      readonly valid: false;
      readonly redirectAllowed: true;
      readonly redirectTo: string;
      readonly error:
        | "invalid_request"
        | "unsupported_response_type"
        | "invalid_scope"
        | "invalid_target";
      readonly errorDescription: string;
    };

export interface OAuthStoreService {
  readonly registerClient: (input: {
    readonly clientName: string;
    readonly redirectUris: readonly string[];
    readonly grantTypes: readonly OAuthGrantType[];
    readonly responseTypes: readonly OAuthResponseType[];
    readonly scopes: readonly ParticipantScope[];
    readonly logoUri?: string | null | undefined;
    readonly clientUri?: string | null | undefined;
    readonly policyUri?: string | null | undefined;
    readonly tosUri?: string | null | undefined;
  }) => Effect.Effect<
    | { readonly _tag: "Registered"; readonly client: OAuthClientSnapshot }
    | { readonly _tag: "InvalidClientMetadata"; readonly reason: string },
    StorageUnavailable
  >;
  readonly lookupClient: (
    clientId: OAuthClientId,
  ) => Effect.Effect<OAuthClientSnapshot | undefined, StorageUnavailable>;
  readonly exchangeCode: (input: {
    readonly code: string;
    readonly clientId: OAuthClientId;
    readonly redirectUri: string;
    readonly resource: string;
    readonly codeVerifier: string;
  }) => Effect.Effect<OAuthTokenExchangeOutcome, StorageUnavailable>;
  readonly refreshToken: (input: {
    readonly refreshToken: string;
    readonly clientId: OAuthClientId;
    readonly resource: string;
    readonly requestedScopes?: readonly ParticipantScope[] | undefined;
  }) => Effect.Effect<OAuthTokenExchangeOutcome, StorageUnavailable>;
  readonly revokeToken: (input: {
    readonly token: string;
    readonly clientId: OAuthClientId;
  }) => Effect.Effect<
    | { readonly _tag: "Revoked"; readonly familyId: OAuthFamilyId }
    | { readonly _tag: "Noop" },
    StorageUnavailable
  >;
}

export class OAuthStore extends Context.Service<
  OAuthStore,
  OAuthStoreService
>()("@nech/application/OAuthStore") {}

export interface OAuthRegisterInput {
  readonly clientName: string;
  readonly redirectUris: readonly string[];
  readonly grantTypes?: readonly string[] | undefined;
  readonly responseTypes?: readonly string[] | undefined;
  readonly tokenEndpointAuthMethod?: string | undefined;
  readonly scope?: string | undefined;
  readonly logoUri?: string | undefined;
  readonly clientUri?: string | undefined;
  readonly policyUri?: string | undefined;
  readonly tosUri?: string | undefined;
}

export interface OAuthServiceShape {
  readonly registerClient: (
    input: OAuthRegisterInput,
  ) => Effect.Effect<OAuthRegisterClientOutcome, StorageUnavailable>;
  readonly lookupClient: (
    clientId: OAuthClientId,
  ) => Effect.Effect<OAuthClientSnapshot | undefined, StorageUnavailable>;
  readonly validateAuthorize: (
    input: OAuthAuthorizeValidationRequest,
  ) => Effect.Effect<OAuthAuthorizeValidationOutcome, StorageUnavailable>;
  readonly approveAuthorization: (
    command: ApproveOAuthCommand,
    canonicalResource: string,
  ) => Effect.Effect<
    ApproveOAuthResponse,
    Unauthenticated | ConnectionScopeFailure,
    ParticipantInvocation
  >;
  readonly exchangeCode: (input: {
    readonly code: string;
    readonly clientId: OAuthClientId;
    readonly redirectUri: string;
    readonly resource: string | undefined;
    readonly canonicalResource: string;
    readonly codeVerifier: string;
  }) => Effect.Effect<OAuthTokenExchangeOutcome, StorageUnavailable>;
  readonly refreshToken: (input: {
    readonly refreshToken: string;
    readonly clientId: OAuthClientId;
    readonly resource: string | undefined;
    readonly canonicalResource: string;
    readonly scope: string | undefined;
  }) => Effect.Effect<OAuthTokenExchangeOutcome, StorageUnavailable>;
  readonly revokeToken: (input: {
    readonly token: string;
    readonly clientId: OAuthClientId;
  }) => Effect.Effect<
    | { readonly _tag: "Ok" }
    | { readonly _tag: "InvalidClient"; readonly reason: string },
    StorageUnavailable
  >;
}

export class OAuthService extends Context.Service<
  OAuthService,
  OAuthServiceShape
>()("@nech/application/OAuthService") {}

function buildRedirectWithParams(
  redirectUri: string,
  params: Readonly<Record<string, string | undefined>>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) {
      url.searchParams.set(key, value);
    }
  }
  return url.toString();
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

function validateOptionalMetadataUri(
  raw: string | undefined,
  field: ClientMetadataUriField,
):
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly reason: string } {
  if (raw === undefined) {
    return { ok: true, value: null };
  }
  const checked = validateClientMetadataUri(raw, field);
  if (!checked.ok) {
    return { ok: false, reason: checked.reason };
  }
  return { ok: true, value: checked.uri };
}

function readSafeStoredMetadataUri(
  raw: string | null,
  field: ClientMetadataUriField,
): string | undefined {
  if (raw === null) return undefined;
  const checked = validateClientMetadataUri(raw, field);
  return checked.ok ? checked.uri : undefined;
}

export const OAuthServiceLive: Layer.Layer<
  OAuthService,
  never,
  OAuthStore | ConnectionUnitOfWork
> = Layer.effect(
  OAuthService,
  Effect.gen(function* () {
    const store = yield* OAuthStore;
    const connectionUow = yield* ConnectionUnitOfWork;

    return {
      registerClient: (input) =>
        Effect.gen(function* () {
          const trimmedName = input.clientName.trim();
          if (
            trimmedName.length < 1 ||
            trimmedName.length > 120 ||
            hasControlChar(trimmedName)
          ) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: "client_name must be 1 to 120 printable characters",
            };
          }
          if (input.tokenEndpointAuthMethod !== "none") {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: 'token_endpoint_auth_method must be "none"',
            };
          }
          if (
            input.redirectUris.length < 1 ||
            input.redirectUris.length > OAUTH_MAX_REDIRECT_URIS
          ) {
            return {
              _tag: "Error" as const,
              error: "invalid_redirect_uri" as const,
              description: `redirect_uris must contain 1 to ${OAUTH_MAX_REDIRECT_URIS} URIs`,
            };
          }
          const uniqueUris = new Set<string>();
          for (const rawUri of input.redirectUris) {
            const check = validateOAuthRedirectUri(rawUri);
            if (!check.ok) {
              return {
                _tag: "Error" as const,
                error: "invalid_redirect_uri" as const,
                description: check.error.reason,
              };
            }
            if (uniqueUris.has(rawUri)) {
              return {
                _tag: "Error" as const,
                error: "invalid_redirect_uri" as const,
                description: "duplicate redirect_uri values are not allowed",
              };
            }
            uniqueUris.add(rawUri);
          }

          const rawGrants = input.grantTypes ?? [
            "authorization_code",
            "refresh_token",
          ];
          const grantTypes: OAuthGrantType[] = [];
          for (const g of rawGrants) {
            if (g !== "authorization_code" && g !== "refresh_token") {
              return {
                _tag: "Error" as const,
                error: "invalid_client_metadata" as const,
                description: `unsupported grant_type "${g}"`,
              };
            }
            if (!grantTypes.includes(g)) {
              grantTypes.push(g);
            }
          }
          if (!grantTypes.includes("authorization_code")) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: 'grant_types must include "authorization_code"',
            };
          }

          const rawResponses = input.responseTypes ?? ["code"];
          if (rawResponses.length !== 1 || rawResponses[0] !== "code") {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: 'response_types must be ["code"]',
            };
          }

          const parsedScopes = parseOAuthScopeString(
            input.scope,
            PARTICIPANT_SCOPES,
            PARTICIPANT_SCOPES,
          );
          if (!parsedScopes.ok) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: parsedScopes.error.reason,
            };
          }

          const logoUriCheck = validateOptionalMetadataUri(
            input.logoUri,
            "logo_uri",
          );
          if (!logoUriCheck.ok) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: logoUriCheck.reason,
            };
          }
          const clientUriCheck = validateOptionalMetadataUri(
            input.clientUri,
            "client_uri",
          );
          if (!clientUriCheck.ok) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: clientUriCheck.reason,
            };
          }
          const policyUriCheck = validateOptionalMetadataUri(
            input.policyUri,
            "policy_uri",
          );
          if (!policyUriCheck.ok) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: policyUriCheck.reason,
            };
          }
          const tosUriCheck = validateOptionalMetadataUri(
            input.tosUri,
            "tos_uri",
          );
          if (!tosUriCheck.ok) {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: tosUriCheck.reason,
            };
          }

          const created = yield* store.registerClient({
            clientName: trimmedName,
            redirectUris: [...uniqueUris],
            grantTypes,
            responseTypes: ["code"],
            scopes: parsedScopes.value,
            logoUri: logoUriCheck.value,
            clientUri: clientUriCheck.value,
            policyUri: policyUriCheck.value,
            tosUri: tosUriCheck.value,
          });
          if (created._tag === "InvalidClientMetadata") {
            return {
              _tag: "Error" as const,
              error: "invalid_client_metadata" as const,
              description: created.reason,
            };
          }
          return { _tag: "Registered" as const, client: created.client };
        }),

      lookupClient: (clientId) => store.lookupClient(clientId),

      validateAuthorize: (input) =>
        Effect.gen(function* () {
          if (input.clientId === null) {
            return {
              valid: false as const,
              redirectAllowed: false as const,
              error: "invalid_client" as const,
              errorDescription: "missing or malformed client_id",
            };
          }
          const client = yield* store.lookupClient(input.clientId);
          if (client === undefined || client.revokedAt !== null) {
            return {
              valid: false as const,
              redirectAllowed: false as const,
              error: "invalid_client" as const,
              errorDescription: "unknown or revoked OAuth client",
            };
          }
          if (input.redirectUri === undefined || input.redirectUri === "") {
            return {
              valid: false as const,
              redirectAllowed: false as const,
              error: "invalid_redirect_uri" as const,
              errorDescription: "redirect_uri is required",
            };
          }
          const verifiedRedirectUri = input.redirectUri;
          const uriValid = validateOAuthRedirectUri(verifiedRedirectUri);
          if (
            !uriValid.ok ||
            !matchesRegisteredRedirectUri({
              registeredUris: client.redirectUris,
              candidateUri: verifiedRedirectUri,
              mode: "authorize",
            })
          ) {
            return {
              valid: false as const,
              redirectAllowed: false as const,
              error: "invalid_redirect_uri" as const,
              errorDescription:
                "redirect_uri does not match registered client redirect URIs",
            };
          }

          const redirectError = (
            error:
              | "invalid_request"
              | "unsupported_response_type"
              | "invalid_scope"
              | "invalid_target",
            errorDescription: string,
            includeState = true,
          ): OAuthAuthorizeValidationOutcome => ({
            valid: false,
            redirectAllowed: true,
            redirectTo: buildRedirectWithParams(verifiedRedirectUri, {
              error,
              error_description: errorDescription,
              ...(includeState ? { state: input.state } : {}),
            }),
            error,
            errorDescription,
          });

          if (input.state !== undefined && input.state.length > 512) {
            return redirectError(
              "invalid_request",
              "state exceeds maximum length of 512 characters",
              false,
            );
          }

          if (input.responseType !== "code") {
            return redirectError(
              "unsupported_response_type",
              'response_type must be "code"',
            );
          }
          if (input.codeChallengeMethod !== "S256") {
            return redirectError(
              "invalid_request",
              'code_challenge_method must be "S256"',
            );
          }
          if (
            input.codeChallenge === undefined ||
            !isValidOAuthPkceChallenge(input.codeChallenge)
          ) {
            return redirectError(
              "invalid_request",
              "valid S256 code_challenge is required",
            );
          }
          const resourceCheck = canonicalizeOAuthResource(
            input.resource,
            input.canonicalResource,
          );
          if (!resourceCheck.ok) {
            return redirectError("invalid_target", resourceCheck.error.reason);
          }

          const defaultAuthorizeScopes: readonly ParticipantScope[] =
            client.scopes.includes("messages:read") &&
            client.scopes.includes("messages:send")
              ? ["messages:read", "messages:send"]
              : client.scopes;
          const scopeCheck = parseOAuthScopeString(
            input.scope,
            client.scopes,
            defaultAuthorizeScopes,
          );
          if (!scopeCheck.ok) {
            return redirectError("invalid_scope", scopeCheck.error.reason);
          }

          const logoUri = readSafeStoredMetadataUri(client.logoUri, "logo_uri");
          const clientUri = readSafeStoredMetadataUri(
            client.clientUri,
            "client_uri",
          );
          const policyUri = readSafeStoredMetadataUri(
            client.policyUri,
            "policy_uri",
          );
          const tosUri = readSafeStoredMetadataUri(client.tosUri, "tos_uri");

          return {
            valid: true as const,
            clientId: client.clientId,
            clientName: client.clientName,
            redirectUri: input.redirectUri,
            resource: resourceCheck.value,
            codeChallenge: input.codeChallenge,
            scopes: scopeCheck.value,
            state: input.state,
            ...(logoUri !== undefined ? { logoUri } : {}),
            ...(clientUri !== undefined ? { clientUri } : {}),
            ...(policyUri !== undefined ? { policyUri } : {}),
            ...(tosUri !== undefined ? { tosUri } : {}),
          };
        }),

      approveAuthorization: (command, canonicalResource) =>
        Effect.gen(function* () {
          const invocation = yield* ParticipantInvocation;
          const principal = yield* invocation.currentPrincipal;
          if (principal.kind !== "human" || principal.authMode !== "jwt") {
            return yield* Effect.fail(
              new Forbidden({
                reason:
                  "only active human JWT principals can approve MCP OAuth",
              }),
            );
          }

          const client = yield* store.lookupClient(command.clientId);
          if (client === undefined || client.revokedAt !== null) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: "unknown or revoked OAuth client",
                issues: ["unknown or revoked OAuth client"],
              }),
            );
          }
          if (
            !matchesRegisteredRedirectUri({
              registeredUris: client.redirectUris,
              candidateUri: command.redirectUri,
              mode: "authorize",
            })
          ) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: "redirect_uri is not registered for this OAuth client",
                issues: ["redirect_uri mismatch"],
              }),
            );
          }
          const resourceCheck = canonicalizeOAuthResource(
            command.resource,
            canonicalResource,
          );
          if (!resourceCheck.ok) {
            return yield* Effect.fail(
              new InvalidInput({
                reason: resourceCheck.error.reason,
                issues: [resourceCheck.error.reason],
              }),
            );
          }
          for (const scope of command.scopes) {
            if (!client.scopes.includes(scope)) {
              return yield* Effect.fail(
                new InvalidInput({
                  reason: `scope "${scope}" is not allowed for this client`,
                  issues: [`scope "${scope}" not allowed`],
                }),
              );
            }
          }

          const issued = yield* connectionUow.transaction(principal, (scope) =>
            Effect.gen(function* () {
              let connectionId: ConnectionId;
              switch (command.target.mode) {
                case "existing":
                  connectionId = command.target.connectionId;
                  break;
                case "create": {
                  const created = yield* scope.createConnection({
                    participant: {
                      mode: "create",
                      displayName: command.target.displayName,
                      participantKind: command.target.participantKind,
                    },
                    transport: "mcp",
                    provider: command.target.provider,
                    destination: null,
                    joinGeneral: command.target.participantKind === "agent",
                    channelIds: [],
                  });
                  connectionId = created.connectionId;
                  break;
                }
                case "existing-participant": {
                  const created = yield* scope.createConnection({
                    participant: {
                      mode: "existing",
                      participantId: command.target.participantId,
                    },
                    transport: "mcp",
                    provider: command.target.provider,
                    destination: null,
                    joinGeneral: false,
                    channelIds: [],
                  });
                  connectionId = created.connectionId;
                  break;
                }
                default: {
                  const unhandled: never = command.target;
                  return unhandled;
                }
              }
              return yield* scope.issueOAuthCode({
                clientId: command.clientId,
                connectionId,
                redirectUri: command.redirectUri,
                resource: resourceCheck.value,
                codeChallenge: command.codeChallenge,
                scopes: command.scopes,
              });
            }),
          );

          const redirectTo = buildRedirectWithParams(command.redirectUri, {
            code: issued.code,
            state: command.state,
          });
          return {
            code: issued.code,
            redirectTo,
            connectionId: issued.connectionId,
            scopes: [...issued.scopes],
            expiresAt: issued.expiresAt.toISOString(),
          };
        }),

      exchangeCode: (input) =>
        Effect.gen(function* () {
          const resourceCheck = canonicalizeOAuthResource(
            input.resource,
            input.canonicalResource,
          );
          const effectiveResource = resourceCheck.ok ? resourceCheck.value : "";
          const safeRedirectUri = input.redirectUri.includes("\u0000")
            ? ""
            : input.redirectUri;
          const outcome = yield* store.exchangeCode({
            code: input.code,
            clientId: input.clientId,
            redirectUri: safeRedirectUri,
            resource: effectiveResource,
            codeVerifier: input.codeVerifier,
          });
          if (!resourceCheck.ok && outcome._tag === "InvalidGrant") {
            return {
              _tag: "InvalidTarget" as const,
              reason: resourceCheck.error.reason,
            };
          }
          return outcome;
        }),

      refreshToken: (input) =>
        Effect.gen(function* () {
          const resourceCheck = canonicalizeOAuthResource(
            input.resource,
            input.canonicalResource,
          );
          let requestedScopes: readonly ParticipantScope[] | undefined;
          if (resourceCheck.ok && input.scope !== undefined) {
            const parsed = parseOAuthScopeString(input.scope);
            if (!parsed.ok) {
              return {
                _tag: "InvalidScope" as const,
                reason: parsed.error.reason,
              };
            }
            requestedScopes = parsed.value;
          }
          const outcome = yield* store.refreshToken({
            refreshToken: input.refreshToken,
            clientId: input.clientId,
            resource: resourceCheck.ok ? resourceCheck.value : "",
            requestedScopes,
          });
          if (!resourceCheck.ok && outcome._tag !== "RefreshReplayed") {
            return {
              _tag: "InvalidTarget" as const,
              reason: resourceCheck.error.reason,
            };
          }
          return outcome;
        }),

      revokeToken: (input) =>
        Effect.gen(function* () {
          const client = yield* store.lookupClient(input.clientId);
          if (client === undefined || client.revokedAt !== null) {
            return {
              _tag: "InvalidClient" as const,
              reason: "unknown or revoked OAuth client",
            };
          }
          yield* store.revokeToken(input);
          return { _tag: "Ok" as const };
        }),
    };
  }),
);
