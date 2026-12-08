import type {
  ConnectionId,
  CredentialLookupStore,
  MachinePrincipal,
  OAuthClientId,
  ParticipantPrincipal,
  Result,
  WorkspaceId,
} from "@nech/auth";
import { authenticateMcpOAuthToken } from "@nech/auth";
import {
  exchangeCode,
  issueCode,
  listSigningSecrets,
  refreshToken,
  revokeToken,
  type ConnectionAdminFailure,
  type ExchangeOAuthCodeInput,
  type IssueOAuthCodeFailure,
  type IssueOAuthCodeInput,
  type IssuedOAuthCode,
  type OAuthTokenFamily,
  type OAuthTokenResult,
  type RefreshOAuthTokenInput,
  type RlsDb,
  type SigningSecretMetadata,
  type StorageFailure,
} from "@nech/db";
import {
  canonicalizeOAuthResource,
  parseApproveOAuthCommand,
  validateOAuthRedirectUri,
  type ApproveOAuthCommand,
  type ApproveOAuthInput,
  type OAuthRedirectValidationResult,
  type OAuthTargetValidationError,
} from "@nech/domain";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type ValidateOAuthRedirectUriWitness = AssertAssignable<
  (raw: string) => OAuthRedirectValidationResult,
  typeof validateOAuthRedirectUri
>;

export type ParseApproveOAuthCommandWitness = AssertAssignable<
  (
    value: ApproveOAuthInput,
  ) => import("effect").Effect.Effect<
    ApproveOAuthCommand,
    import("@nech/domain").InvalidInput
  >,
  typeof parseApproveOAuthCommand
>;

export type CanonicalizeOAuthResourceWitness = AssertAssignable<
  (
    raw: string | undefined,
    canonicalResource: string,
  ) => Result<string, OAuthTargetValidationError>,
  typeof canonicalizeOAuthResource
>;

export type IssueCodeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    input: IssueOAuthCodeInput,
  ) => Promise<Result<IssuedOAuthCode, IssueOAuthCodeFailure | StorageFailure>>,
  typeof issueCode
>;

export type ExchangeCodeWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    input: ExchangeOAuthCodeInput,
  ) => Promise<Result<OAuthTokenResult, StorageFailure>>,
  typeof exchangeCode
>;

export type RefreshTokenWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    input: RefreshOAuthTokenInput,
  ) => Promise<Result<OAuthTokenResult, StorageFailure>>,
  typeof refreshToken
>;

export type RevokeTokenWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    input: { readonly token: string; readonly clientId: OAuthClientId },
  ) => Promise<
    Result<
      | {
          readonly _tag: "Revoked";
          readonly familyId: OAuthTokenFamily["familyId"];
        }
      | { readonly _tag: "Noop" },
      StorageFailure
    >
  >,
  typeof revokeToken
>;

export type ListSigningSecretsWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    connectionId: ConnectionId,
  ) => Promise<
    Result<
      readonly SigningSecretMetadata[],
      ConnectionAdminFailure | StorageFailure
    >
  >,
  typeof listSigningSecrets
>;

export type AuthenticateMcpOAuthTokenWitness = AssertAssignable<
  (
    store: CredentialLookupStore,
    rawToken: string,
    expectedResource: string,
    optionalExpectedWorkspaceId?: WorkspaceId,
    now?: () => Date,
  ) => Promise<Result<MachinePrincipal, import("@nech/auth").AuthFailure>>,
  typeof authenticateMcpOAuthToken
>;

export const signingSecretMetadataHidesCiphertext: "ciphertext" extends keyof SigningSecretMetadata
  ? never
  : true = true;

export const signingSecretMetadataHidesKeyId: "keyId" extends keyof SigningSecretMetadata
  ? never
  : true = true;

export const signingSecretMetadataHidesSigningSecret: "signingSecret" extends keyof SigningSecretMetadata
  ? never
  : true = true;

export const approveOAuthRequiresS256: AssertNotAssignable<
  ApproveOAuthCommand,
  Omit<ApproveOAuthCommand, "codeChallenge">
> = true;
