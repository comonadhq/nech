import type {
  ConversationId,
  MessageId,
  ParticipantPrincipal,
  Result,
} from "@nech/auth";
import type { ConversationMessageDto } from "@nech/contracts";
import {
  appendMessageInTx,
  deleteMessageInTx,
  editMessageInTx,
  listMessageRevisionsInTx,
  previewMessageDeletionInTx,
  listThreadMessagesInTx,
  markConversationReadInTx,
  searchMessagesInTx,
  type AppendFailure,
  type DeletedMessageRecord,
  type DeleteMessageInput,
  type EditedMessageRecord,
  type EditMessageInput,
  type MarkConversationReadInput,
  type MessageDeletionPreviewRecord,
  type MessageMutationFailure,
  type MessageQueryFailure,
  type MessageRevisionsListRecord,
  type MessageToAppend,
  type PostedMessage,
  type ReadCursorRecord,
  type RlsTx,
  type SearchMessagesQuery,
  type SearchMessagesResultRecord,
  type StorageFailure,
  type ThreadMessagesRecord,
} from "@nech/db";
import {
  toDeleteMessageWireRecord,
  toEditMessageWireRecord,
  toListMessageRevisionsWireRecord,
  toListThreadMessagesWireRecord,
  toMarkConversationReadWireRecord,
  toPreviewMessageDeletionWireRecord,
  toSearchMessagesWireRecord,
  toSendMessageWireRecord,
  type ConversationMessage,
  type DeleteMessageResponse,
  type EditMessageResponse,
  type ListMessageRevisionsResponse,
  type ListThreadMessagesResponse,
  type MarkConversationReadResponse,
  type PreviewMessageDeletionResponse,
  type SearchMessagesResponse,
  type SendMessageResponse,
} from "@nech/domain";

type AssertAssignable<T, U extends T> = [T, U];

export type AppendMessageWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: MessageToAppend,
  ) => Promise<Result<PostedMessage, AppendFailure | StorageFailure>>,
  typeof appendMessageInTx
>;

export type EncodeSendWitness = AssertAssignable<
  (posted: PostedMessage) => SendMessageResponse,
  typeof toSendMessageWireRecord
>;

export type EditMessageWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: EditMessageInput,
  ) => Promise<
    Result<EditedMessageRecord, MessageMutationFailure | StorageFailure>
  >,
  typeof editMessageInTx
>;

export type EncodeEditWitness = AssertAssignable<
  (edited: EditedMessageRecord) => EditMessageResponse,
  typeof toEditMessageWireRecord
>;

export type DeleteMessageWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: DeleteMessageInput,
  ) => Promise<
    Result<DeletedMessageRecord, MessageMutationFailure | StorageFailure>
  >,
  typeof deleteMessageInTx
>;

export type EncodeDeleteWitness = AssertAssignable<
  (deleted: DeletedMessageRecord) => DeleteMessageResponse,
  typeof toDeleteMessageWireRecord
>;

export type PreviewDeletionWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: DeleteMessageInput,
  ) => Promise<
    Result<
      MessageDeletionPreviewRecord,
      MessageMutationFailure | StorageFailure
    >
  >,
  typeof previewMessageDeletionInTx
>;

export type EncodePreviewDeletionWitness = AssertAssignable<
  (preview: MessageDeletionPreviewRecord) => PreviewMessageDeletionResponse,
  typeof toPreviewMessageDeletionWireRecord
>;

export type ListThreadWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    conversationId: ConversationId,
    threadRootMessageId: MessageId,
    limit: number,
    afterSequence?: bigint | undefined,
  ) => Promise<
    Result<ThreadMessagesRecord, MessageQueryFailure | StorageFailure>
  >,
  typeof listThreadMessagesInTx
>;

export type EncodeThreadWitness = AssertAssignable<
  (thread: ThreadMessagesRecord) => ListThreadMessagesResponse,
  typeof toListThreadMessagesWireRecord
>;

export type ListRevisionsWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    conversationId: ConversationId,
    messageId: MessageId,
  ) => Promise<
    Result<MessageRevisionsListRecord, MessageQueryFailure | StorageFailure>
  >,
  typeof listMessageRevisionsInTx
>;

export type EncodeRevisionsWitness = AssertAssignable<
  (list: MessageRevisionsListRecord) => ListMessageRevisionsResponse,
  typeof toListMessageRevisionsWireRecord
>;

export type SearchMessagesWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    query: SearchMessagesQuery,
  ) => Promise<
    Result<SearchMessagesResultRecord, MessageQueryFailure | StorageFailure>
  >,
  typeof searchMessagesInTx
>;

export type EncodeSearchWitness = AssertAssignable<
  (result: SearchMessagesResultRecord) => SearchMessagesResponse,
  typeof toSearchMessagesWireRecord
>;

export type MarkReadWitness = AssertAssignable<
  (
    tx: RlsTx,
    principal: ParticipantPrincipal,
    input: MarkConversationReadInput,
  ) => Promise<Result<ReadCursorRecord, MessageQueryFailure | StorageFailure>>,
  typeof markConversationReadInTx
>;

export type EncodeMarkReadWitness = AssertAssignable<
  (cursor: ReadCursorRecord) => MarkConversationReadResponse,
  typeof toMarkConversationReadWireRecord
>;

type AssertNotAssignable<Target, Source> = [Source] extends [Target]
  ? never
  : true;

export const liveCannotHaveEmptyBlocks: AssertNotAssignable<
  ConversationMessage,
  Omit<Extract<ConversationMessage, { readonly status: "live" }>, "blocks"> & {
    readonly blocks: readonly [];
  }
> = true;

export const deletedCannotHaveNonEmptyBlocks: AssertNotAssignable<
  ConversationMessageDto,
  Omit<
    Extract<ConversationMessageDto, { readonly status: "deleted" }>,
    "blocks"
  > & {
    readonly blocks: readonly [
      { readonly type: "text"; readonly text: string },
    ];
  }
> = true;

export const deletedCannotHaveNonEmptyMentions: AssertNotAssignable<
  ConversationMessageDto,
  Omit<
    Extract<ConversationMessageDto, { readonly status: "deleted" }>,
    "mentions"
  > & {
    readonly mentions: readonly [
      { readonly participantId: string; readonly displayName: string },
    ];
  }
> = true;
