import type {
  AuthFailure,
  ConversationId,
  CredentialLookupStore,
  ParticipantPrincipal,
  Result,
  StreamPrincipal,
  WorkspaceId,
} from "@nech/auth";
import {
  consumeStreamTicket,
  issueStreamTicketInTx,
  parseRealtimeNotification,
  verifyRealtimeAccess,
  type IssuedStreamTicket,
  type IssueStreamTicketInput,
  type RealtimeNotification,
  type RealtimeTicketFailure,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
  type VerifiedRealtimeAccess,
} from "@nech/db";
import {
  toIssueStreamTicketWireRecord,
  type IssuedStreamTicketSnapshot,
  type IssueStreamTicketResponse,
} from "@nech/domain";

type AssertAssignable<T, U extends T> = [T, U];
type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export type IssueTicketWitness = AssertAssignable<
  (
    tx: RlsTx,
    input: IssueStreamTicketInput,
  ) => Promise<Result<IssuedStreamTicket, RealtimeTicketFailure>>,
  typeof issueStreamTicketInTx
>;

export type ConsumeTicketWitness = AssertAssignable<
  (
    store: CredentialLookupStore,
    rawToken: string,
    workspaceId: WorkspaceId,
    now?: () => Date,
  ) => Promise<Result<StreamPrincipal, AuthFailure>>,
  typeof consumeStreamTicket
>;

export type VerifyAccessWitness = AssertAssignable<
  (
    rlsDb: RlsDb,
    principal: ParticipantPrincipal,
    conversationIds: readonly ConversationId[],
  ) => Promise<Result<VerifiedRealtimeAccess, StorageFailure>>,
  typeof verifyRealtimeAccess
>;

export type ParseNotifyWitness = AssertAssignable<
  (raw: string) => Result<RealtimeNotification, string>,
  typeof parseRealtimeNotification
>;

export type EncodeTicketWitness = AssertAssignable<
  (snapshot: IssuedStreamTicketSnapshot) => IssueStreamTicketResponse,
  typeof toIssueStreamTicketWireRecord
>;

type ReadCursorNotification = Extract<
  RealtimeNotification,
  { readonly t: "read_cursor.updated" }
>;

type MessageCreatedNotification = Extract<
  RealtimeNotification,
  { readonly t: "message.created" }
>;

export const readCursorHasNoSequenceKey: "s" extends keyof ReadCursorNotification
  ? never
  : true = true;

export const messageCreatedRequiresSequence: AssertNotAssignable<
  MessageCreatedNotification,
  Omit<MessageCreatedNotification, "s">
> = true;
