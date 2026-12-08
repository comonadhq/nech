import type { ParticipantPrincipal, Result, SecretCipher } from "@nech/auth";
import {
  revokeConnectionInTx,
  revokeCredentialInTx,
  rotateCredentialInTx,
  setConnectionSecretInTx,
  type ConnectionAdminFailure,
  type ConnectionSecretSummary,
  type CredentialSummary,
  type RevokeConnectionInput,
  type RevokeCredentialInput,
  type RevokedConnection,
  type RevokedCredential,
  type RlsTx,
  type RotateCredentialInput,
  type RotatedCredential,
  type SetConnectionSecretInput,
  type StorageFailure,
} from "@nech/db";
import {
  classifyIpAddress,
  parseDestinationUrl,
  type CanonicalDestinationUrl,
  type DestinationPolicyOptions,
  type DestinationRejected,
  type IpClassification,
} from "@nech/domain";
import {
  deliverToStoredDestination,
  resolveDestination,
  sendPinned,
  type EgressDnsError,
  type EgressFailure,
  type PinnedAddress,
  type PinnedHttpRequest,
  type PinnedHttpResponse,
  type ResolveDestinationOptions,
  type SendPinnedOptions,
} from "@nech/runtime";
import type { Effect } from "effect";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type RotateCredentialWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: RotateCredentialInput,
  ) => Promise<
    Result<RotatedCredential, ConnectionAdminFailure | StorageFailure>
  >,
  typeof rotateCredentialInTx
>;

export type RevokeCredentialWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: RevokeCredentialInput,
  ) => Promise<
    Result<RevokedCredential, ConnectionAdminFailure | StorageFailure>
  >,
  typeof revokeCredentialInTx
>;

export type RevokeConnectionWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: RevokeConnectionInput,
  ) => Promise<
    Result<RevokedConnection, ConnectionAdminFailure | StorageFailure>
  >,
  typeof revokeConnectionInTx
>;

export type SetConnectionSecretWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    cipher: SecretCipher,
    input: SetConnectionSecretInput,
  ) => Promise<
    Result<ConnectionSecretSummary, ConnectionAdminFailure | StorageFailure>
  >,
  typeof setConnectionSecretInTx
>;

export type ParseDestinationWitness = AssertAssignable<
  (
    rawUrl: string,
    options?: DestinationPolicyOptions,
  ) => Result<CanonicalDestinationUrl, DestinationRejected>,
  typeof parseDestinationUrl
>;

export type ClassifyIpWitness = AssertAssignable<
  (rawIp: string) => IpClassification,
  typeof classifyIpAddress
>;

export type ResolveDestinationWitness = AssertAssignable<
  (
    destination: CanonicalDestinationUrl,
    options?: ResolveDestinationOptions,
  ) => Effect.Effect<PinnedAddress, DestinationRejected | EgressDnsError>,
  typeof resolveDestination
>;

export type SendPinnedWitness = AssertAssignable<
  (
    pinned: PinnedAddress,
    request: PinnedHttpRequest,
    options?: SendPinnedOptions,
  ) => Effect.Effect<PinnedHttpResponse, EgressFailure>,
  typeof sendPinned
>;

export type DeliverStoredWitness = typeof deliverToStoredDestination;

export const credentialSummaryHidesTokenHash: "tokenHash" extends keyof CredentialSummary
  ? never
  : true = true;

export const credentialSummaryHidesRawToken: "rawToken" extends keyof CredentialSummary
  ? never
  : true = true;

export const pinnedAddressRequiresPinnedIp: AssertNotAssignable<
  PinnedAddress,
  Omit<PinnedAddress, "pinnedIp">
> = true;

export const pinnedAddressRequiresDestination: AssertNotAssignable<
  PinnedAddress,
  Omit<PinnedAddress, "destination">
> = true;
