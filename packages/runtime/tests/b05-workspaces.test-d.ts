import type { ParticipantPrincipal, Result, UserId } from "@nech/auth";
import {
  createDirectMessageInTx,
  createWorkspaceWithGeneral,
  issueWorkspaceInviteInTx,
  publishChannelInstructionsInTx,
  redeemWorkspaceInvite,
  type ChannelInstructionVersionRecord,
  type ConversationLifecycleFailure,
  type ConversationMembershipState,
  type CreateDirectMessageInput,
  type CreateWorkspaceInput,
  type InviteManageFailure,
  type InviteRedeemFailure,
  type InviteTokenRecord,
  type IssueInviteInput,
  type PublishInstructionsInput,
  type RedeemInviteInput,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
  type WorkspaceCreateFailure,
  type WorkspaceMembership,
  type WorkspaceRecord,
} from "@nech/db";
import {
  toCreateWorkspaceWireRecord,
  toRedeemWorkspaceInviteWireRecord,
  type CreateWorkspaceResponse,
  type RedeemWorkspaceInviteResponse,
} from "@nech/domain";

type AssertAssignable<T, U extends T> = [T, U];

export type CreateWorkspaceWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    input: CreateWorkspaceInput,
  ) => Promise<
    Result<WorkspaceRecord, WorkspaceCreateFailure | StorageFailure>
  >,
  typeof createWorkspaceWithGeneral
>;

export type EncodeCreatedWorkspaceWitness = AssertAssignable<
  (record: WorkspaceRecord) => CreateWorkspaceResponse,
  typeof toCreateWorkspaceWireRecord
>;

export type IssueInviteWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: IssueInviteInput,
  ) => Promise<Result<InviteTokenRecord, InviteManageFailure | StorageFailure>>,
  typeof issueWorkspaceInviteInTx
>;

export type RedeemInviteWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    input: RedeemInviteInput,
  ) => Promise<
    Result<WorkspaceMembership, InviteRedeemFailure | StorageFailure>
  >,
  typeof redeemWorkspaceInvite
>;

export type EncodeRedeemedInviteWitness = AssertAssignable<
  (membership: WorkspaceMembership) => RedeemWorkspaceInviteResponse,
  typeof toRedeemWorkspaceInviteWireRecord
>;

export type CreateDmWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: CreateDirectMessageInput,
  ) => Promise<
    Result<
      ConversationMembershipState,
      ConversationLifecycleFailure | StorageFailure
    >
  >,
  typeof createDirectMessageInTx
>;

export type PublishInstructionsWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: PublishInstructionsInput,
  ) => Promise<
    Result<
      ChannelInstructionVersionRecord,
      ConversationLifecycleFailure | StorageFailure
    >
  >,
  typeof publishChannelInstructionsInTx
>;

export async function composedOnboardingFlow(
  rlsDb: RlsDb,
  ownerUserId: UserId,
  joinerUserId: UserId,
  rawToken: string,
): Promise<
  | Result<CreateWorkspaceResponse, WorkspaceCreateFailure | StorageFailure>
  | Result<RedeemWorkspaceInviteResponse, InviteRedeemFailure | StorageFailure>
> {
  const created = await createWorkspaceWithGeneral(rlsDb, {
    userId: ownerUserId,
    slug: "acme-flow",
    name: "Acme Flow",
    displayName: "Owner",
  });
  if (!created.ok) return created;
  const wireCreated = toCreateWorkspaceWireRecord(created.value);
  if (wireCreated.workspaceSlug === "") {
    return { ok: true, value: wireCreated };
  }
  const redeemed = await redeemWorkspaceInvite(rlsDb, {
    userId: joinerUserId,
    rawToken,
    displayName: "Member",
  });
  if (!redeemed.ok) return redeemed;
  return { ok: true, value: toRedeemWorkspaceInviteWireRecord(redeemed.value) };
}
